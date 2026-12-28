/**
 * The part of the web app that connects controllers with the browser and the workspace. A
 * controller never touches the files of the workspace: it asks here, and every call is about the
 * initiative that it belongs to. This file must not load the SDK that runs the agents.
 */
import { dirname } from "node:path";
import type { Server, WebSocketHandler } from "bun";
import { z } from "zod";
import type { KnownTools } from "../../application/agent-tools.ts";
import type { AtelierService } from "../../application/atelier-service.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";
import { WorkspaceVersionError } from "../../application/upgrade-gate.ts";
import type { UserMessage } from "../../model/index.ts";
import type { LoadedWorkspaceExtension } from "../extensions/workspace-extensions.ts";
import {
  ATELIER_TOOLS,
  operationToolName,
  runAtelierTool,
} from "./atelier-tools.ts";
import { codeVersion, sourceFolder } from "./code-version.ts";
import { getErrorMessage } from "./errors.ts";
import { REFUSED } from "./hub-codes.ts";
import {
  type AgentsState,
  type AgentsUsage,
  agentActionSchema,
  type ControllerState,
  consoleMessageSchema,
  EMPTY_CONTROLLER_STATE,
  type Entry,
  isGroupOver,
  isOverDay,
  NO_USAGE,
  type TaskGroup,
} from "./model.ts";
import { createPeer, type Peer } from "./peer.ts";
import type { ControllerSetup } from "./protocol.ts";
import { createRunHistory, MAX_KEPT } from "./run-history.ts";
import { createUsageLog, type UsageEntry } from "./usage-log.ts";

const PATH = "/api/agents/";
const PUBLISH_MS = 60;

type Socket = Bun.ServerWebSocket<AgentsSocketData>;

export type AgentsSocketData = { readonly initiativeId: string } & (
  | { readonly kind: "state" }
  | { readonly kind: "console"; readonly instanceId: string }
  | ControllerConnection
);

interface ControllerConnection {
  readonly initiativeId: string;
  readonly kind: "controller";
  readonly controllerId: string;
  /** What code it runs. */
  readonly code: string | null;
  peer?: Peer;
  /** It said goodbye, so its agents do not count as active any longer. */
  done?: boolean;
  /** The connection has ended. */
  gone?: boolean;
  /** Its last sign of life, while that is being saved. The end of the connection waits for it. */
  saving?: Promise<unknown>;
}

export interface AgentHub {
  /** Null if the request is for something else. The caller checks that it is local. */
  readonly upgrade: (
    request: Request,
    server: Server<AgentsSocketData>,
  ) => Response | Promise<Response> | undefined | null;
  readonly websocket: WebSocketHandler<AgentsSocketData> & {
    readonly maxPayloadLength: number;
  };
  /** Ends them, because the workspace needs an upgrade. */
  readonly stopControllers: () => void;
  readonly close: () => void;
}

/** Everything about the agents of one initiative. */
interface Room {
  controller?: Socket;
  state: ControllerState;
  setup?: ControllerSetup;
  sentSetup: string;
  waiting: readonly TaskGroup[];
  readonly groups: Map<string, TaskGroup>;
  /** Done when the groups from before are there. */
  readonly loaded: Promise<void>;
  known: KnownTools;
  outdated: boolean;
  usage: AgentsUsage;
  dayLimit: number | null;
  readonly tabs: Set<Socket>;
  /** The open consoles of each instance. */
  readonly viewers: Map<string, Set<Socket>>;
}

const claimSchema = z.object({
  agent: z.string(),
  instance: z.string(),
  claimForMs: z.number().int().positive(),
});
const foundSchema = z.object({
  skills: z.array(z.string()).exactOptional(),
  /** The tools of each server. Null if they are not known at the moment. */
  servers: z.record(z.string(), z.array(z.string()).nullable()).exactOptional(),
});
const threadsSchema = z.object({
  /** Only replies in these threads. */
  threads: z.array(z.string()).exactOptional(),
  notThreads: z.array(z.string()).exactOptional(),
});
const holdSchema = z.object({
  signalIds: z.array(z.string()),
  claimId: z.string(),
  taskIds: z.array(z.string()),
  /** Missing if it only asks whether it still has the tasks. */
  claimForMs: z.number().int().positive().optional(),
});
const finishSchema = z.object({
  claimId: z.string(),
  taskIds: z.array(z.string()).min(1),
  result: z.enum(["done", "failed", "skipped", "waiting"]),
  summary: z.string().exactOptional(),
  next: z.string().exactOptional(),
  checks: z
    .array(
      z.object({
        number: z.number().int(),
        result: z.enum(["passed", "failed", "not-run"]),
        note: z.string().exactOptional(),
      }),
    )
    .exactOptional(),
  about: z.array(z.string()).exactOptional(),
  waitsFor: z
    .object({ collection: z.string(), id: z.string() })
    .exactOptional(),
  alsoWaitsFor: z
    .array(z.object({ collection: z.string(), id: z.string() }))
    .exactOptional(),
  claimForMs: z.number().int().positive(),
});
const messageSchema = z.object({
  text: z.string().min(1),
  agent: z.string(),
  instance: z.string(),
  claimForMs: z.number().int().positive(),
});
/** What the user typed to the agent that calls. The controller adds it, and not the agent. */
const messagesIn = (input: unknown): readonly UserMessage[] =>
  z
    .object({
      messages: z.array(
        z.object({ id: z.string(), text: z.string(), at: z.string() }),
      ),
    })
    .safeParse(input).data?.messages ?? [];
const questionSchema = z.object({
  title: z.string().min(1),
  text: z.string().min(1),
  options: z
    .array(
      z.object({
        label: z.string().min(1),
        description: z.string().exactOptional(),
        recommended: z.boolean().exactOptional(),
      }),
    )
    .default([]),
});
const askSchema = z.object({
  claimId: z.string(),
  taskIds: z.array(z.string()).min(1),
  claimForMs: z.number().int().positive(),
  id: z.string().optional(),
  question: questionSchema.optional(),
  more: z.array(questionSchema).default([]),
  pages: z.array(z.string()).default([]),
});
const answerSchema = z.object({
  id: z.string(),
  selected: z.array(z.number().int().min(0)),
  text: z.string(),
});
/** Without a claim, the instance has no task, so it can read but not change anything. */
const toolCallSchema = z.object({
  name: z.string(),
  input: z.unknown(),
  claimId: z.string().default("none"),
});
const continueSchema = claimSchema.extend({
  taskIds: z.array(z.string()).min(1),
});
const activeSchema = z.object({
  roles: z.array(z.object({ id: z.string(), problem: z.string().optional() })),
  instances: z.array(z.string()),
  /** For how long this holds if the controller does not say it again. */
  ttlMs: z.number().int().positive(),
});

export function createAgentHub(options: {
  readonly workspaceDir: string;
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly extensions: readonly LoadedWorkspaceExtension[];
}): AgentHub {
  const { service, events, workspaceDir } = options;
  const cwd = dirname(workspaceDir);
  const keyExtensions = options.extensions.flatMap((x) =>
    x.path && x.module.modelKeys ? [{ name: x.namespace, module: x.path }] : [],
  );
  const rooms = new Map<string, Room>();
  const last = new WeakMap<Socket, string>();
  let closing = false;
  const report = (err: unknown) => {
    // What is still running when the web app stops cannot finish.
    // The web app already said that the workspace needs an upgrade.
    if (!closing && !(err instanceof WorkspaceVersionError))
      console.error(`[atelier] ${getErrorMessage(err)}`);
  };

  const history = createRunHistory(workspaceDir, () => service.checkVersions());
  const usageLog = createUsageLog(workspaceDir, () => service.checkVersions());
  // Read once, because this process keeps the code that it started with.
  const code = codeVersion();
  const sourceDir = sourceFolder();

  /** Why no new task may start today, if that is so. */
  const dayProblem = (
    usage: AgentsUsage,
    dayLimit: number | null,
  ): string | undefined =>
    isOverDay({ usage, dayLimit })
      ? `The agents used what they may cost today ($${((dayLimit ?? 0) + usage.allowedToday).toFixed(2)})`
      : undefined;
  const overDay = async (initiativeId: string) =>
    dayProblem(
      await usageLog.read(initiativeId),
      roomOf(initiativeId).dayLimit,
    );
  const checkDay = async (initiativeId: string) => {
    const room = roomOf(initiativeId);
    room.usage = await usageLog.read(initiativeId);
    const now = dayProblem(room.usage, room.dayLimit);
    if (now !== room.setup?.dayProblem) await refresh(initiativeId);
    else publish();
  };

  /** Without its controller, a task cannot go on. It is back in line for another agent. */
  const given = (group: TaskGroup): TaskGroup => ({
    ...group,
    status: "closed",
    reason: CONTROLLER_GONE,
    endedAt: group.endedAt ?? Date.now(),
  });
  const load = async (id: string, groups: Map<string, TaskGroup>) => {
    for (const group of await history.list(id)) {
      // The controller may have been faster with something newer.
      if (groups.has(group.id)) continue;
      groups.set(group.id, isGroupOver(group) ? group : given(group));
    }
  };

  const roomOf = (id: string): Room => {
    const known = rooms.get(id);
    if (known) return known;
    const groups = new Map<string, TaskGroup>();
    const room: Room = {
      state: EMPTY_CONTROLLER_STATE,
      sentSetup: "",
      waiting: [],
      groups,
      loaded: load(id, groups).catch(report),
      known: { skills: [], mcpTools: {} },
      outdated: false,
      usage: NO_USAGE,
      dayLimit: null,
      tabs: new Set(),
      viewers: new Map(),
    };
    rooms.set(id, room);
    return room;
  };
  const peerOf = (room: Room | undefined): Peer | undefined => {
    const data = room?.controller?.data;
    return data?.kind === "controller" ? data.peer : undefined;
  };

  // --- What the browser sees ---

  let publishing: ReturnType<typeof setTimeout> | undefined;
  const publish = () => {
    publishing ??= setTimeout(() => {
      publishing = undefined;
      for (const room of rooms.values()) {
        if (room.tabs.size === 0 || !room.setup) continue;
        const text = JSON.stringify(stateOf(room, room.setup));
        for (const tab of room.tabs) {
          if (text === last.get(tab)) continue;
          last.set(tab, text);
          tab.send(text);
        }
      }
    }, PUBLISH_MS);
  };

  const stateOf = (room: Room, setup: ControllerSetup): AgentsState => {
    const own = [...room.groups.values()];
    const known = new Set(
      own
        .filter((g) => !isGroupOver(g))
        .flatMap((g) => g.tasks.flatMap((t) => (t.id ? [t.id] : []))),
    );
    return {
      ...room.state,
      connected: room.controller !== undefined,
      outdated: room.outdated,
      roles: setup.roles,
      settings: Object.fromEntries(
        Object.entries(setup.settings).map(([id, s]) => [id, s.shared]),
      ),
      personal: Object.fromEntries(
        Object.entries(setup.settings).map(([id, s]) => [id, s.personal]),
      ),
      skills: room.known.skills,
      mcpServers: room.controller
        ? room.state.mcpServers.map((s) =>
            s.tools.length > 0
              ? s
              : { ...s, tools: room.known.mcpTools[s.name] ?? [] },
          )
        : Object.entries(room.known.mcpTools).map(([name, tools]) => ({
            name,
            tools,
            address: "",
            status: "unknown" as const,
            login: false,
          })),
      usage: room.usage,
      dayLimit: room.dayLimit,
      groups: [
        ...own,
        // The controller may know about one of them already.
        ...room.waiting.filter((g) => !known.has(g.id)),
      ],
    };
  };

  /** Reads what the workspace says about agents again, and tells the controller about it. */
  const reading = new Map<string, Promise<void>>();
  const queued = new Map<string, Promise<void>>();
  /** One at a time, because an older one that ends last would bring old settings back. */
  const refresh = (initiativeId: string): Promise<void> => {
    // It has not read anything yet, so it will see what just changed.
    const waiting = queued.get(initiativeId);
    if (waiting) return waiting;
    const before = reading.get(initiativeId) ?? Promise.resolve();
    const next = before
      .catch(() => {})
      .then(() => {
        queued.delete(initiativeId);
        reading.set(initiativeId, next);
        return read(initiativeId);
      });
    queued.set(initiativeId, next);
    return next;
  };

  const read = async (initiativeId: string) => {
    const room = roomOf(initiativeId);
    await room.loaded;
    await service.inInitiative(initiativeId, async () => {
      const [catalog, settings, waiting, known, operations, config] =
        await Promise.all([
          service.listRoles(),
          service.listRoleSettings(),
          service.listWaitingForAgents(),
          service.getKnownTools(),
          service.listOperations(),
          service.getConfig(),
        ]);
      // Last, because it can change while the rest is read.
      const usage = await usageLog.read(initiativeId);
      room.usage = usage;
      room.dayLimit = config.agentLimitPerDay ?? null;
      const problem = dayProblem(usage, room.dayLimit);
      room.setup = {
        initiativeId,
        cwd,
        roles: catalog.roles,
        settings,
        keyExtensions,
        ...(sourceDir ? { sourceDir } : {}),
        ...(problem ? { dayProblem: problem } : {}),
        tools: [
          ...ATELIER_TOOLS,
          ...operations.map(({ name, description, input }) => ({
            name: operationToolName(name),
            label: name,
            description,
            input,
          })),
        ],
      };
      room.known = known;
      room.waiting = waiting.map((task) => ({
        id: task.id,
        roleId: task.agent,
        title: task.title,
        source: task.source,
        status: task.status,
        ...(task.reason ? { reason: task.reason } : {}),
        tasks: [{ id: task.id, label: task.title, status: "open" as const }],
        tokens: { input: 0, cached: 0, output: 0 },
        cost: 0,
      }));
    });
    const setup = JSON.stringify(room.setup);
    if (room.controller && setup !== room.sentSetup) {
      room.sentSetup = setup;
      peerOf(room)?.tell("setup", room.setup);
    }
    publish();
  };

  let refreshing: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = events.subscribe(() => {
    // One request can cause many events.
    refreshing ??= setTimeout(() => {
      refreshing = undefined;
      for (const [id, room] of rooms) {
        if (!room.controller && room.tabs.size === 0) continue;
        refresh(id)
          .then(() => peerOf(room)?.tell("changed"))
          .catch(report);
      }
    }, PUBLISH_MS);
  });

  // --- What a controller can ask for ---

  /** The instance that adds and commits files now. */
  let committing: string | undefined;

  const answer = (connection: ControllerConnection) => {
    const { initiativeId, controllerId } = connection;
    const calls: Record<string, (input: unknown) => Promise<unknown>> = {
      claim: async (input) => {
        const { agent, instance, claimForMs } = claimSchema.parse(input);
        if (await overDay(initiativeId)) return null;
        return service.claimNextPendingSignal(
          undefined,
          claimForMs,
          undefined,
          {
            agent,
            instance,
            initiativeId,
            ...threadsSchema.parse(input),
          },
        );
      },
      /** Which of these pages and records are not what an instance has read any more. */
      changed: async (input) =>
        service.findChanged(z.record(z.string(), z.string()).parse(input)),
      hold: async (input) => {
        const { claimId, signalIds, taskIds, claimForMs } =
          holdSchema.parse(input);
        const tasks = await service.checkTasks(claimId, taskIds);
        if (claimForMs === undefined || !tasks.some((t) => t.held)) {
          return { tasks };
        }
        for (const id of signalIds) {
          try {
            const signal = await service.renewSignalClaim(
              id,
              claimId,
              claimForMs,
            );
            const until = signal.tasks.find(
              (t) => t.claimId === claimId && t.claimExpiresAt,
            )?.claimExpiresAt;
            return { tasks, until };
          } catch {
            // Its tasks of this signal are finished. A claim can cover others.
          }
        }
        return { tasks };
      },
      finish: async (input) => service.finishTasks(finishSchema.parse(input)),
      /** Keeps what was found on this machine, for the settings and the CLI. */
      found: async (input) => {
        const { skills, servers } = foundSchema.parse(input);
        const known = await service.getKnownTools();
        const next = {
          skills: skills ? [...new Set(skills)].sort() : known.skills,
          mcpTools: servers
            ? Object.fromEntries(
                Object.entries(servers).map(([name, tools]) => [
                  name,
                  tools ?? known.mcpTools[name] ?? [],
                ]),
              )
            : known.mcpTools,
        };
        if (JSON.stringify(next) === JSON.stringify(known)) return;
        await service.saveKnownTools(next);
        await refresh(initiativeId);
        publish();
      },
      release: async (input) => {
        const { signalIds, claimId } = holdSchema
          .pick({ signalIds: true, claimId: true })
          .parse(input);
        for (const id of signalIds) {
          // Some of them can be finished, which is fine.
          await service.releaseSignal(id, claimId).catch(() => {});
        }
      },
      free: async (input) =>
        service.freePlaces(z.array(z.string()).parse(input)),
      place: async (input) => {
        const { claimId, take } = z
          .object({ claimId: z.string(), take: z.boolean() })
          .parse(input);
        return take
          ? service.takeProjectFiles(claimId)
          : service.setProjectPlace(claimId, false);
      },
      /** Lets one instance at a time use the index of Git. Says whether it is this one. */
      commit: async (input) => {
        const { instance, take } = z
          .object({ instance: z.string(), take: z.boolean() })
          .parse(input);
        const own = `${initiativeId}/${instance}`;
        if (take && (committing ?? own) === own) committing = own;
        else if (!take && committing === own) committing = undefined;
        return committing === own;
      },
      ask: async (input) => {
        const { question, id, ...rest } = askSchema.parse(input);
        if (!question && !id) throw new Error("There is no question.");
        return service.ask({
          ...rest,
          ...(id ? { id } : question ? { question } : {}),
        });
      },
      answer: async (input) => {
        const { id, ...own } = answerSchema.parse(input);
        await service.answerQuestion(id, own);
      },
      /** Gives an instance its tasks back once their question has an answer. */
      continue: async (input) => {
        const { agent, instance, claimForMs, taskIds } =
          continueSchema.parse(input);
        const work = await service.claimNextPendingSignal(
          undefined,
          claimForMs,
          undefined,
          { agent, instance, initiativeId },
          taskIds,
        );
        if (!work) return { withdrawn: await service.whyGone(taskIds) };
        const item = work.items.find((i) => i.answer);
        const answers = item?.answers ?? (item?.answer ? [item.answer] : []);
        return {
          work,
          answer:
            answers.length > 0
              ? await service.readAnswers(answers)
              : "The question was deleted.",
        };
      },
      message: async (input) => {
        const { text, claimForMs, ...by } = messageSchema.parse(input);
        const problem = await overDay(initiativeId);
        if (problem) throw new Error(`${problem}.`);
        return {
          ...(await service.startMessage(text, claimForMs, by)),
          together: [],
        };
      },
      operation: async (input) => {
        const { name, input: own, claimId } = toolCallSchema.parse(input);
        return service.runOperation(name, own, claimId);
      },
      tool: async (input) => {
        const { name, input: own, claimId } = toolCallSchema.parse(input);
        const operation = (await service.listOperations()).find(
          (o) => operationToolName(o.name) === name,
        );
        return operation
          ? service.runOperation(operation.name, own, claimId)
          : runAtelierTool(name, own, { service, workspaceDir });
      },
      active: async (input) => {
        // A new day can have started.
        checkDay(initiativeId).catch(report);
        const { ttlMs, roles, instances } = activeSchema.parse(input);
        // It has stopped in the meantime. This would block the next controller.
        if (connection.gone) return;
        const saved = service.setActiveAgents(
          initiativeId,
          {
            roles: roles.map(({ id, problem }) => ({
              id,
              ...(problem ? { problem } : {}),
            })),
            instances,
            controllerId,
          },
          ttlMs,
        );
        // The one before can still wait for the lock, and could then be saved after this one.
        connection.saving = Promise.allSettled([connection.saving, saved]);
        await saved;
      },
    };
    return async (name: string, input: unknown) => {
      const call = Object.hasOwn(calls, name) ? calls[name] : undefined;
      if (!call) throw new Error(`The web app does not know "${name}".`);
      return service.inInitiative(initiativeId, () =>
        // This is what the user chose or typed. No tool of an agent leads here.
        name === "answer"
          ? call(input)
          : service.asAgent(() => call(input), messagesIn(input)),
      );
    };
  };

  const hear = (room: Room, ws: Socket, name: string, data: unknown) => {
    switch (name) {
      case "state":
        room.state = data as ControllerState;
        closeGoneConsoles(room);
        publish();
        return;
      case "group": {
        const group = data as TaskGroup;
        room.groups.set(group.id, group);
        history.save(ws.data.initiativeId, group).catch(report);
        const over = [...room.groups.values()].filter(isGroupOver);
        for (const old of over.slice(0, -MAX_KEPT)) {
          room.groups.delete(old.id);
        }
        publish();
        return;
      }
      case "entry": {
        const { groupId, entry } = data as {
          readonly groupId: string;
          readonly entry: Entry;
        };
        history.add(ws.data.initiativeId, groupId, [entry]).catch(report);
        return;
      }
      case "usage": {
        const { initiativeId } = ws.data;
        usageLog
          .add(initiativeId, data as UsageEntry)
          .then(() => checkDay(initiativeId))
          .catch(report);
        return;
      }
      case "draw": {
        const { instanceId, text } = data as {
          readonly instanceId: string;
          readonly text: string;
        };
        for (const tab of room.viewers.get(instanceId) ?? []) tab.send(text);
        return;
      }
      case "bye":
        if (ws.data.kind === "controller") ws.data.done = true;
    }
  };

  const connectController = async (ws: Socket) => {
    const { data } = ws;
    if (data.kind !== "controller") return;
    const { initiativeId, controllerId } = data;
    try {
      await service.checkVersions();
    } catch (err) {
      if (!(err instanceof WorkspaceVersionError)) throw err;
      ws.close(REFUSED, VERSIONS_DIFFER);
      return;
    }
    const known = (await service.listInitiatives()).some(
      (i) => i.id === initiativeId,
    );
    if (!known) {
      ws.close(REFUSED, `There is no initiative "${initiativeId}".`);
      return;
    }
    const room = roomOf(initiativeId);
    const owner = (await service.getActiveAgents())[initiativeId];
    const other =
      owner?.controllerId !== undefined &&
      owner.controllerId !== controllerId &&
      Date.parse(owner.expiresAt) > Date.now();
    if (room.controller || other) {
      ws.close(
        REFUSED,
        "A controller already runs for this initiative. Stop it first with Ctrl+C in its terminal.",
      );
      return;
    }
    if (owner?.controllerId !== controllerId) {
      await service.forgetInstances(initiativeId);
    }
    // It would keep the place although nobody is there.
    if (data.gone) return;
    data.peer = createPeer({
      send: (message) => void ws.send(JSON.stringify(message)),
      answer: answer(data),
      hear: (name, value) => hear(room, ws, name, value),
    });
    room.controller = ws;
    room.outdated = data.code !== null && data.code !== code;
    room.sentSetup = "";
    // Its tasks from before a restart of the web app arrive again.
    await refresh(initiativeId);
  };

  const disconnectController = async (ws: Socket) => {
    const { data } = ws;
    if (data.kind !== "controller") return;
    data.peer?.close();
    data.gone = true;
    // The controller comes back after a restart of the web app, and keeps its place until then.
    if (closing) return;
    const room = rooms.get(data.initiativeId);
    if (!room || room.controller !== ws) return;
    delete room.controller;
    if (committing?.startsWith(`${data.initiativeId}/`)) committing = undefined;
    room.state = {
      ...room.state,
      instances: [],
      problems: {},
    };
    closeGoneConsoles(room);
    for (const [id, group] of room.groups) {
      if (isGroupOver(group)) continue;
      const over = given(group);
      room.groups.set(id, over);
      history.save(data.initiativeId, over).catch(report);
    }
    publish();
    await data.saving;
    const active = (await service.getActiveAgents())[data.initiativeId];
    if (active?.controllerId !== data.controllerId) return;
    if (data.done) {
      await service.setActiveAgents(data.initiativeId, null);
      return;
    }
    // It may come back, so your own agent gets nothing until then. Another one can take over.
    const { expiresAt, controllerId: _gone, ...rest } = active;
    await service.setActiveAgents(
      data.initiativeId,
      rest,
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
  };

  // --- Consoles ---

  const closeGoneConsoles = (room: Room) => {
    const running = new Set(room.state.instances.map((i) => i.id));
    for (const [id, viewers] of room.viewers) {
      if (running.has(id)) continue;
      room.viewers.delete(id);
      for (const tab of viewers) tab.close(4404, NOT_RUNNING);
    }
  };

  const openConsole = (ws: Socket) => {
    const { data } = ws;
    if (data.kind !== "console") return;
    const room = rooms.get(data.initiativeId);
    if (!room?.state.instances.some((i) => i.id === data.instanceId)) {
      ws.close(4404, NOT_RUNNING);
      return;
    }
    const viewers = room.viewers.get(data.instanceId) ?? new Set();
    room.viewers.set(data.instanceId, viewers);
    viewers.add(ws);
  };

  const closeConsole = (ws: Socket) => {
    const { data } = ws;
    if (data.kind !== "console") return;
    const room = rooms.get(data.initiativeId);
    const viewers = room?.viewers.get(data.instanceId);
    viewers?.delete(ws);
    if (viewers?.size !== 0) return;
    room?.viewers.delete(data.instanceId);
    peerOf(room)?.tell("console", {
      instanceId: data.instanceId,
      type: "hide",
    });
  };

  /** A tab that sends its size for the first time needs everything that is on the screen. */
  const drawn = new WeakSet<Socket>();

  const onMessage = (ws: Socket, message: string | Buffer) => {
    const { data } = ws;
    if (data.kind === "controller") {
      data.peer?.receive(message);
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(String(message));
    } catch {
      return;
    }
    const peer = peerOf(rooms.get(data.initiativeId));
    if (data.kind === "state") {
      const action = agentActionSchema.safeParse(json);
      if (!action.success) return;
      if (action.data.type === "allow-today") {
        usageLog
          .allow(data.initiativeId, action.data.amount)
          .then(() => checkDay(data.initiativeId))
          .catch(report);
        return;
      }
      peer?.tell("act", action.data);
      return;
    }
    const parsed = consoleMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const { instanceId } = data;
    if (parsed.data.type === "input") {
      peer?.tell("console", { instanceId, ...parsed.data });
      return;
    }
    const { cols, rows } = parsed.data;
    const type = drawn.has(ws) ? "resize" : "show";
    drawn.add(ws);
    peer?.tell("console", { instanceId, type, cols, rows });
  };

  return {
    upgrade: (request, server) => {
      const { pathname, searchParams } = new URL(request.url);
      if (!pathname.startsWith(PATH)) return null;
      const [section, id] = pathname.slice(PATH.length).split("/");
      const initiativeId = searchParams.get("initiative");
      const controllerId = searchParams.get("controller");
      if (section === "record" && id && initiativeId) {
        return history
          .read(initiativeId, id)
          .then((entries) => Response.json({ entries }))
          .catch(() => new Response("Not Found", { status: 404 }));
      }
      const data: AgentsSocketData | undefined = !initiativeId
        ? undefined
        : section === "state"
          ? { kind: "state", initiativeId }
          : section === "console" && id
            ? {
                kind: "console",
                initiativeId,
                instanceId: decodeURIComponent(id),
              }
            : section === "controller" && controllerId
              ? {
                  kind: "controller",
                  initiativeId,
                  controllerId,
                  code: searchParams.get("code"),
                }
              : undefined;
      if (data && server.upgrade(request, { data })) return undefined;
      return new Response("Not Found", { status: 404 });
    },
    websocket: {
      maxPayloadLength: 16 * 1024 * 1024,
      open: (ws) => {
        const { data } = ws;
        if (data.kind === "controller") {
          connectController(ws).catch((err) => {
            report(err);
            ws.close(1011, "The web app had a problem");
          });
        } else if (data.kind === "console") {
          openConsole(ws);
        } else {
          roomOf(data.initiativeId).tabs.add(ws);
          refresh(data.initiativeId).catch(report);
        }
      },
      message: onMessage,
      close: (ws) => {
        if (ws.data.kind === "controller") {
          disconnectController(ws).catch(report);
        } else if (ws.data.kind === "console") {
          closeConsole(ws);
        } else {
          rooms.get(ws.data.initiativeId)?.tabs.delete(ws);
        }
      },
    },
    stopControllers: () => {
      for (const { controller } of rooms.values()) {
        controller?.close(REFUSED, VERSIONS_DIFFER);
      }
    },
    close: () => {
      closing = true;
      unsubscribe();
      clearTimeout(publishing);
      clearTimeout(refreshing);
    },
  };
}

const VERSIONS_DIFFER =
  "The workspace was saved by another version of Atelier.";
const CONTROLLER_GONE =
  "The controller stopped before this was done. The tasks are in line again.";
const NOT_RUNNING = "This instance is not running";

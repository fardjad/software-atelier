/**
 * The part of the web app that connects controllers with the browser and the workspace. A
 * controller never touches the files of the workspace: it asks here, and every call is about the
 * initiative that it belongs to. This file must not load the SDK that runs the agents,
 * or anything of the controller.
 */

import { dirname } from "node:path";
import type { Server, WebSocketHandler } from "bun";
import { z } from "zod";
import type { KnownTools } from "../../application/agents/index.ts";
import { operationToolName } from "../../application/extending/index.ts";
import type { InitiativeRef } from "../../application/workspace/index.ts";
import {
  InitiativeNotFoundError,
  WorkspaceVersionError,
} from "../../application/workspace/index.ts";
import {
  idInLocalName,
  operationText,
  type UserMessage,
} from "../../model/index.ts";
import type { EventBus } from "../adapters/events/event-bus.ts";
import type { LoadedWorkspaceExtension } from "../adapters/extensions/workspace-extensions.ts";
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
} from "../protocol/agents.ts";
import type { ControllerSetup, UsageEntry } from "../protocol/controller.ts";
import { REFUSED } from "../protocol/hub-codes.ts";
import type { UseCases } from "../shared/atelier.ts";
import { codeVersion, sourceFolder } from "../shared/code-version.ts";
import { getErrorMessage } from "../shared/errors.ts";
import { createPeer, type Peer } from "../shared/peer.ts";
import {
  ATELIER_TOOLS,
  operationTool,
  runAtelierTool,
} from "./atelier-tools.ts";
import { createRunHistory, MAX_KEPT } from "./run-history.ts";
import { createSavedOutputs } from "./saved-outputs.ts";
import { createUsageLog } from "./usage-log.ts";

/** `/controller`, `/agents/state`, `/agents/console/<instance>`, or `/agents/record/<group>`. */
const PATH =
  /^\/api\/initiatives\/([^/]+)\/(?:(controller)|agents\/(state|console|record)(?:\/([^/]+))?)$/;
const PUBLISH_MS = 60;

type Socket = Bun.ServerWebSocket<AgentsSocketData>;

export type AgentsSocketData = {
  /** Null if there is no such initiative. */
  readonly initiative: InitiativeRef | null;
} & (
  | { readonly kind: "state" }
  | { readonly kind: "console"; readonly instanceId: string }
  | ControllerConnection
);

interface ControllerConnection {
  readonly kind: "controller";
  readonly controllerId: string;
  /** What it asked for. */
  readonly initiativeId: string;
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
  ) => Response | Promise<Response | undefined> | undefined | null;
  readonly websocket: WebSocketHandler<AgentsSocketData> & {
    readonly maxPayloadLength: number;
  };
  /** Ends them, because the workspace needs an upgrade. */
  readonly stopControllers: () => void;
  readonly beginClose: () => void;
  readonly close: () => Promise<void>;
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
  extensions: z.array(z.string()).exactOptional(),
  /** The tools of each server. Null if they are not known at the moment. */
  servers: z.record(z.string(), z.array(z.string()).nullable()).exactOptional(),
});
const affinitySchema = z.object({
  series: z.string().min(1),
  contextGroup: z.string().min(1).exactOptional(),
  afterOriginId: z.string().min(1).exactOptional(),
});
const threadsSchema = z.object({
  /** Only replies in these threads. */
  threads: z.array(z.string()).exactOptional(),
  notThreads: z.array(z.string()).exactOptional(),
  affinity: affinitySchema.exactOptional(),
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
  resultFields: z.record(z.string(), z.unknown()).exactOptional(),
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
const userRequestSchema = z.object({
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
  request: userRequestSchema.optional(),
  more: z.array(userRequestSchema).default([]),
  pages: z.array(z.string()).default([]),
});
const answerSchema = z.object({
  collection: z.string().min(1),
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
const keepSchema = z.object({
  instance: z.string(),
  tasks: z.array(z.string()),
});
const activeSchema = z.object({
  roles: z.array(z.object({ id: z.string(), problem: z.string().optional() })),
  instances: z.array(z.string()),
  /** For how long this holds if the controller does not say it again. */
  ttlMs: z.number().int().positive(),
});

export function createAgentHub(options: {
  readonly workspaceDir: string;
  readonly useCases: UseCases;
  readonly events: EventBus;
  readonly extensions: readonly LoadedWorkspaceExtension[];
}): AgentHub {
  const { useCases, events, workspaceDir } = options;
  const cwd = dirname(workspaceDir);
  const keyExtensions = options.extensions.flatMap((x) =>
    x.path && x.module.modelKeys ? [{ name: x.id, module: x.path }] : [],
  );
  /** By local name, because another initiative can have the same id later. */
  const rooms = new Map<string, Room>();
  const roomIn = ({ initiative }: AgentsSocketData): Room | undefined =>
    initiative ? rooms.get(initiative.localName) : undefined;
  const last = new WeakMap<Socket, string>();
  let closing = false;
  const pending = new Set<Promise<unknown>>();
  const track = (promise: Promise<unknown>) => {
    pending.add(promise);
    void promise.finally(() => pending.delete(promise));
  };
  const report = (err: unknown) => {
    // What is still running when the web app stops cannot finish.
    // The web app already said that the workspace needs an upgrade.
    // An initiative that is gone has nothing to save any more.
    if (
      !closing &&
      !(err instanceof WorkspaceVersionError) &&
      !(err instanceof InitiativeNotFoundError)
    )
      console.error(`[atelier] ${getErrorMessage(err)}`);
  };

  const mayWrite = (localName: string) =>
    useCases.checkVersions.checkLocalData(localName);
  const history = createRunHistory(workspaceDir, mayWrite);
  const usageLog = createUsageLog(workspaceDir, mayWrite);
  const outputs = createSavedOutputs(workspaceDir, mayWrite);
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
  const overDay = async (localName: string) =>
    dayProblem(await usageLog.read(localName), roomOf(localName).dayLimit);
  const checkDay = async (localName: string) => {
    const room = roomOf(localName);
    room.usage = await usageLog.read(localName);
    const now = dayProblem(room.usage, room.dayLimit);
    if (now !== room.setup?.dayProblem) await refresh(localName);
    else publish();
  };

  /** Deletes the full outputs whose tasks have ended, and those of instances that are gone. */
  const deleteOldOutputs = async () => {
    // Listed first, so that a task cannot start in between and lose its new output.
    const saved = await outputs.list();
    if (saved.length === 0) return;
    const unfinished = await useCases.readSignals.listUnfinishedTasks();
    for (const output of saved) {
      const { controller, instance, tasks } = output.owner;
      if (tasks.some((id) => unfinished.has(id))) continue;
      if (tasks.length === 0) {
        const active = await useCases.manageInstances.getActiveAgentsOf(
          output.initiative,
        );
        const runs =
          active &&
          Date.parse(active.expiresAt) > Date.now() &&
          // Without one, its controller may come back.
          (active.controllerId ?? controller) === controller &&
          active.instances.includes(instance);
        if (runs) continue;
      }
      // One that cannot be deleted does not keep the others.
      await outputs.remove(output).catch(report);
    }
  };
  let sweeping = Promise.resolve();
  const sweep = () => {
    sweeping = sweeping.then(deleteOldOutputs).catch(report);
  };
  // What a controller that stopped has left, and what ended while the web app did not run.
  sweep();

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
      loaded: (() => {
        const p = load(id, groups).catch(report);
        track(p);
        return p;
      })(),
      known: { skills: [], mcpTools: {}, extensions: [] },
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
      extensions: room.known.extensions,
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
  const refresh = (localName: string): Promise<void> => {
    if (closing) return Promise.resolve();
    // It has not read anything yet, so it will see what just changed.
    const waiting = queued.get(localName);
    if (waiting) return waiting;
    const before = reading.get(localName) ?? Promise.resolve();
    const next = before
      .catch(() => {})
      .then(() => {
        queued.delete(localName);
        reading.set(localName, next);
        return read(localName);
      });
    queued.set(localName, next);
    track(next.catch(() => {}));
    return next;
  };

  const read = async (localName: string) => {
    if (closing) return;
    const room = roomOf(localName);
    await room.loaded;
    await useCases.contentChanges.inInitiative(localName, async () => {
      const [
        catalog,
        settings,
        waiting,
        known,
        operations,
        config,
        resultFields,
      ] = await Promise.all([
        useCases.manageRoles.listRoles(),
        useCases.manageRoles.listRoleSettings(),
        useCases.routeTasks.waitingForAgents(),
        useCases.manageRoles.getKnownTools(),
        useCases.listContributions.listOperations(),
        useCases.manageInitiatives.getInitiative(),
        useCases.listContributions.listResultFields(),
      ]);
      // Last, because it can change while the rest is read.
      const usage = await usageLog.read(localName);
      room.usage = usage;
      room.dayLimit = config.agentLimitPerDay ?? null;
      const problem = dayProblem(usage, room.dayLimit);
      room.setup = {
        initiativeId: config.id,
        cwd,
        roles: catalog.roles,
        settings,
        keyExtensions,
        ...(sourceDir ? { sourceDir } : {}),
        ...(problem ? { dayProblem: problem } : {}),
        tools: [...ATELIER_TOOLS, ...operations.map(operationTool)],
        resultFields: resultFields.map(({ name, schema }) => ({
          name,
          schema,
        })),
      };
      room.known = known;
      room.waiting = waiting.map((task) => ({
        id: task.id,
        roleId: task.agent,
        title: task.title,
        origin: task.origin,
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

  /** An initiative can be deleted, get another id, or be on another branch. */
  const closeGoneRooms = async () => {
    for (const [localName, room] of [...rooms]) {
      const now = await useCases.manageInitiatives.findInitiative(localName);
      if (now?.localName === localName) continue;
      const id = idInLocalName(localName);
      room.controller?.close(
        REFUSED,
        now
          ? `The initiative "${id}" is called "${now.id}" now. Start the controller with this id.`
          : `The initiative "${id}" is not here any more. It was deleted, or it is on another branch.`,
      );
      for (const tab of room.tabs) tab.close();
      for (const viewers of room.viewers.values()) {
        for (const tab of viewers) tab.close(4404, NOT_RUNNING);
      }
    }
  };

  let refreshing: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = events.subscribe(() => {
    // One request can cause many events.
    refreshing ??= setTimeout(async () => {
      refreshing = undefined;
      await closeGoneRooms().catch(report);
      sweep();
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

  const answer = (
    /** This very object, because it says when the connection has ended. */
    connection: ControllerConnection,
    initiative: InitiativeRef,
  ) => {
    const { controllerId } = connection;
    const { id: initiativeId, localName } = initiative;
    const calls: Record<string, (input: unknown) => Promise<unknown>> = {
      claim: async (input) => {
        const { agent, instance, claimForMs } = claimSchema.parse(input);
        if (await overDay(localName)) return null;
        return useCases.claimTasks.claimNext(undefined, claimForMs, undefined, {
          agent,
          instance,
          initiativeId,
          ...threadsSchema.parse(input),
        });
      },
      /** Which of these pages and records are not what an instance has read any more. */
      changed: async (input) =>
        useCases.readContent.findChanged(
          z.record(z.string(), z.string()).parse(input),
        ),
      hold: async (input) => {
        const { claimId, signalIds, taskIds, claimForMs } =
          holdSchema.parse(input);
        const tasks = await useCases.claimTasks.check(claimId, taskIds);
        if (claimForMs === undefined || !tasks.some((t) => t.held)) {
          return { tasks };
        }
        for (const id of signalIds) {
          try {
            const signal = await useCases.claimTasks.renew(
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
      finish: async (input) =>
        useCases.finishTasks.finish(finishSchema.parse(input)),
      /** Keeps what was found on this machine, for the settings and the CLI. */
      found: async (input) => {
        const { skills, servers, extensions } = foundSchema.parse(input);
        const changed = await useCases.manageRoles.changeKnownTools(
          (known) => ({
            skills: skills ? [...new Set(skills)].sort() : known.skills,
            extensions: extensions ?? known.extensions,
            mcpTools: servers
              ? Object.fromEntries(
                  Object.entries(servers).map(([name, tools]) => [
                    name,
                    tools ?? known.mcpTools[name] ?? [],
                  ]),
                )
              : known.mcpTools,
          }),
        );
        if (!changed) return;
        await refresh(localName);
        publish();
      },
      release: async (input) => {
        const { signalIds, claimId } = holdSchema
          .pick({ signalIds: true, claimId: true })
          .parse(input);
        for (const id of signalIds) {
          // Some of them can be finished, which is fine.
          await useCases.claimTasks.release(id, claimId).catch(() => {});
        }
      },
      free: async (input) =>
        useCases.manageInstances.freePlaces(z.array(z.string()).parse(input)),
      place: async (input) => {
        const { claimId, take } = z
          .object({ claimId: z.string(), take: z.boolean() })
          .parse(input);
        return take
          ? useCases.holdProjectFiles.takeProjectFiles(claimId)
          : useCases.holdProjectFiles.setProjectPlace(claimId, false);
      },
      /** Lets one instance at a time use the index of Git. Says whether it is this one. */
      commit: async (input) => {
        const { instance, take } = z
          .object({ instance: z.string(), take: z.boolean() })
          .parse(input);
        const own = `${localName}/${instance}`;
        if (take && (committing ?? own) === own) committing = own;
        else if (!take && committing === own) committing = undefined;
        return committing === own;
      },
      ask: async (input) => {
        const { request, id, ...rest } = askSchema.parse(input);
        if (!request && !id) throw new Error("There is no request.");
        const saved = await useCases.askUser.ask({
          ...rest,
          ...(id ? { id } : request ? { userRequest: request } : {}),
        });
        return {
          id: saved.id,
          collection: saved.collection,
          request: saved.userRequest,
          ...(saved.more
            ? {
                more: saved.more.map((one) => ({
                  id: one.id,
                  request: one.userRequest,
                })),
              }
            : {}),
          ...(saved.answer ? { answer: saved.answer } : {}),
        };
      },
      answer: async (input) => {
        const { collection, id, ...own } = answerSchema.parse(input);
        await useCases.askUser.reply(collection, id, own);
      },
      /** Gives an instance its tasks back once their awaited record has a reply. */
      continue: async (input) => {
        const { agent, instance, claimForMs, taskIds } =
          continueSchema.parse(input);
        const work = await useCases.claimTasks.claimNext(
          undefined,
          claimForMs,
          undefined,
          { agent, instance, initiativeId },
          taskIds,
        );
        if (!work)
          return { withdrawn: await useCases.readSignals.whyGone(taskIds) };
        const task = work.tasks.find((t) => t.answer);
        const answers = task?.answers ?? (task?.answer ? [task.answer] : []);
        return {
          work,
          answer:
            answers.length > 0
              ? await useCases.askUser.readAnswers(answers)
              : "The awaited record was deleted.",
        };
      },
      message: async (input) => {
        const { text, claimForMs, ...by } = messageSchema.parse(input);
        const problem = await overDay(localName);
        if (problem) throw new Error(`${problem}.`);
        return {
          ...(await useCases.claimTasks.startMessage(text, claimForMs, by)),
          together: [],
        };
      },
      operation: async (input) => {
        const { name, input: own, claimId } = toolCallSchema.parse(input);
        return useCases.runOperation.runOperation(name, own, claimId);
      },
      tool: async (input) => {
        const { name, input: own, claimId } = toolCallSchema.parse(input);
        const operation = (
          await useCases.listContributions.listOperations()
        ).find((o) => operationToolName(o) === name);
        if (!operation) {
          return runAtelierTool(name, own, { useCases, workspaceDir });
        }
        const data = await useCases.runOperation.runOperation(
          operation.name,
          own,
          claimId,
        );
        return { text: operationText(data), data };
      },
      /** A folder for the full text of an output. The instance writes it there itself. */
      keep: async (input) =>
        outputs.add(localName, {
          controller: controllerId,
          ...keepSchema.parse(input),
        }),
      active: async (input) => {
        // A new day can have started.
        checkDay(localName).catch(report);
        // Also for what no change in the workspace says, such as an instance that is gone.
        sweep();
        const { ttlMs, roles, instances } = activeSchema.parse(input);
        // It has stopped in the meantime. This would block the next controller.
        if (connection.gone) return;
        const saved = useCases.manageInstances.setActiveAgents(
          localName,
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
      return useCases.contentChanges.inInitiative(localName, () =>
        // This is what the user chose or typed. No tool of an agent leads here.
        name === "answer"
          ? call(input)
          : useCases.contentChanges.asAgent(
              () => call(input),
              messagesIn(input),
            ),
      );
    };
  };

  const hear = (
    room: Room,
    ws: Socket,
    localName: string,
    name: string,
    data: unknown,
  ) => {
    switch (name) {
      case "state":
        room.state = data as ControllerState;
        closeGoneConsoles(room);
        publish();
        return;
      case "group": {
        const group = data as TaskGroup;
        room.groups.set(group.id, group);
        history.save(localName, group).catch(report);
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
        history.add(localName, groupId, [entry]).catch(report);
        return;
      }
      case "usage": {
        usageLog
          .add(localName, data as UsageEntry)
          .then(() => checkDay(localName))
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
    const { initiative, initiativeId, controllerId } = data;
    try {
      await useCases.checkVersions.checkVersions();
    } catch (err) {
      if (!(err instanceof WorkspaceVersionError)) throw err;
      ws.close(REFUSED, VERSIONS_DIFFER);
      return;
    }
    if (!initiative) {
      ws.close(REFUSED, `There is no initiative "${initiativeId}".`);
      return;
    }
    const { id, localName } = initiative;
    const room = roomOf(localName);
    const owner = await useCases.manageInstances.getActiveAgentsOf(localName);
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
      await useCases.manageInstances.forgetInstances(id);
    }
    // It would keep the place although nobody is there.
    if (data.gone) return;
    const answerFn = answer(data, initiative);
    data.peer = createPeer({
      send: (message) => void ws.send(JSON.stringify(message)),
      answer: (name, input) => {
        const p = answerFn(name, input);
        track(p.catch(() => {}));
        return p;
      },
      hear: (name, value) =>
        track(
          Promise.resolve(hear(room, ws, localName, name, value)).catch(
            () => {},
          ),
        ),
    });
    room.controller = ws;
    room.outdated = data.code !== null && data.code !== code;
    room.sentSetup = "";
    // Its tasks from before a restart of the web app arrive again.
    await refresh(localName);
  };

  const disconnectController = async (ws: Socket) => {
    const { data } = ws;
    if (data.kind !== "controller") return;
    data.peer?.close();
    data.gone = true;
    // The controller comes back after a restart of the web app, and keeps its place until then.
    if (closing) return;
    const room = roomIn(data);
    if (!data.initiative || !room || room.controller !== ws) return;
    const { localName } = data.initiative;
    delete room.controller;
    if (committing?.startsWith(`${localName}/`)) committing = undefined;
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
      history.save(localName, over).catch(report);
    }
    publish();
    await data.saving;
    const active = await useCases.manageInstances.getActiveAgentsOf(localName);
    if (active?.controllerId !== data.controllerId) return;
    // It does not come back while its initiative is away.
    const isGone =
      !(await useCases.manageInitiatives.findInitiative(localName));
    if (isGone) rooms.delete(localName);
    if (data.done || isGone) {
      await useCases.manageInstances.setActiveAgents(localName, null);
      return;
    }
    // It may come back, so the external agent gets nothing until then. Another one can take over.
    const { expiresAt, controllerId: _gone, ...rest } = active;
    await useCases.manageInstances.setActiveAgents(
      localName,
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
    const room = roomIn(data);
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
    const room = roomIn(data);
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
    const peer = peerOf(roomIn(data));
    if (data.kind === "state") {
      const action = agentActionSchema.safeParse(json);
      if (!action.success) return;
      if (action.data.type === "allow-today") {
        const { localName = "" } = data.initiative ?? {};
        usageLog
          .allow(localName, action.data.amount)
          .then(() => checkDay(localName))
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

  const connect = async (
    [, inPath = "", controller, section = controller, id]: RegExpExecArray,
    searchParams: URLSearchParams,
    request: Request,
    server: Server<AgentsSocketData>,
  ): Promise<Response | undefined> => {
    const initiativeId = decodeURIComponent(inPath);
    const controllerId = searchParams.get("controller");
    // Before an upgrade of the workspace, nothing is found, and a controller gets the reason.
    const initiative = await useCases.manageInitiatives
      .findInitiative(initiativeId)
      .catch(() => null);
    if (section === "record" && id && initiative) {
      return history
        .read(initiative.localName, id)
        .then((entries) => Response.json({ entries }))
        .catch(() => new Response("Not Found", { status: 404 }));
    }
    let data: AgentsSocketData | undefined;
    if (section === "controller" && controllerId) {
      const code = searchParams.get("code");
      const kind = "controller";
      data = { kind, initiative, initiativeId, controllerId, code };
    } else if (initiative && section === "state") {
      data = { kind: "state", initiative };
    } else if (initiative && section === "console" && id) {
      const instanceId = decodeURIComponent(id);
      data = { kind: "console", initiative, instanceId };
    }
    if (data && server.upgrade(request, { data })) return undefined;
    return new Response("Not Found", { status: 404 });
  };

  return {
    upgrade: (request, server) => {
      const url = new URL(request.url);
      const path = PATH.exec(url.pathname);
      return path ? connect(path, url.searchParams, request, server) : null;
    },
    websocket: {
      maxPayloadLength: 16 * 1024 * 1024,
      open: (ws) => {
        const { data } = ws;
        if (data.kind === "controller") {
          track(
            connectController(ws).catch((err) => {
              report(err);
              ws.close(1011, "The web app had a problem");
            }),
          );
        } else if (data.kind === "console") {
          openConsole(ws);
        } else {
          const { localName = "" } = data.initiative ?? {};
          roomOf(localName).tabs.add(ws);
          track(refresh(localName).catch(report));
        }
      },
      message: (ws, message) => track(Promise.resolve(onMessage(ws, message))),
      close: (ws) => {
        if (ws.data.kind === "controller") {
          track(disconnectController(ws).catch(report));
        } else if (ws.data.kind === "console") {
          closeConsole(ws);
        } else {
          roomIn(ws.data)?.tabs.delete(ws);
        }
      },
    },
    stopControllers: () => {
      for (const { controller } of rooms.values()) {
        controller?.close(REFUSED, VERSIONS_DIFFER);
      }
    },
    beginClose: () => {
      closing = true;
      unsubscribe();
      clearTimeout(publishing);
      clearTimeout(refreshing);
    },
    close: async () => {
      closing = true;
      unsubscribe();
      clearTimeout(publishing);
      clearTimeout(refreshing);
      while (pending.size > 0) {
        await Promise.allSettled([...pending]);
      }
    },
  };
}

const VERSIONS_DIFFER =
  "The workspace was saved by another version of Atelier.";
const CONTROLLER_GONE =
  "The controller stopped before this was done. The tasks are in line again.";
const NOT_RUNNING = "This instance is not running";

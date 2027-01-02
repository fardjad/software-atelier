/**
 * Runs the agents of one initiative: it claims their tasks from the server, gives them to
 * instances, keeps the claims, and saves the results. It knows neither the workspace nor the SDK
 * that runs an agent.
 */

import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ClaimedWork,
  HeldTask,
  InstanceClaimant,
} from "../../application/signals/index.ts";
import { describeTask, threadOf } from "../../application/signals/index.ts";
import {
  DEFAULT_MAX_CONTEXT_TOKENS,
  MESSAGE_ACTION,
  type Role,
  settingsProblem,
  shortName,
  type TaskDelivery,
  type UserMessage,
} from "../../model/index.ts";
import type { McpConnections, McpEvents } from "../adapters/mcp/connections.ts";
import {
  type AgentAction,
  type AgentInstance,
  type AgentTarget,
  type ControllerState,
  EMPTY_CONTROLLER_STATE,
  type Entry,
  type GroupTask,
  type TaskGroup,
} from "../protocol/agents.ts";
import type {
  AnswerCall,
  AskCall,
  AskResult,
  ControllerSetup,
  FromInstance,
  InstanceMessage,
  InstanceSetup,
  KeepCall,
  Kept,
  MayAsk,
  McpTokenCall,
  PlaceAnswer,
  PlaceCall,
  RequestUsage,
  RoleToken,
  SendCall,
  ToInstance,
  UsageEntry,
} from "../protocol/controller.ts";
import { getErrorMessage } from "../shared/errors.ts";
import {
  missingToolsText,
  type NeededTool,
  type ToolSearch,
  toolsFor,
} from "../shared/needed-tools.ts";
import { DisconnectedError } from "../shared/peer.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";
import type { AppLink } from "./app-link.ts";
import { filesChangedSince } from "./changed-files.ts";
import {
  captureGitBaseline,
  diffGitBaseline,
  type GitBaseline,
} from "./git-baseline.ts";
import type { ModelAccesses } from "./model-access.ts";

/** A token is replaced this long before it ends. */
const TOKEN_MARGIN_MS = 60_000;

/** The process of an instance, seen from the controller. */
export interface InstanceProcess {
  readonly tell: <K extends keyof ToInstance>(
    name: K,
    data: ToInstance[K],
  ) => void;
  /** Freezes the process and the commands that it started, or lets them continue. */
  readonly freeze: (frozen: boolean) => void;
  /** Ends it and every command that it started. Done when all of them are gone. */
  readonly quit: () => Promise<void>;
}

export interface InstanceEvents {
  readonly hear: <K extends keyof FromInstance>(
    name: K,
    data: FromInstance[K],
  ) => void;
  /** Answers a call of the instance. */
  readonly answer: (name: string, input: unknown) => Promise<unknown>;
  /** It ended without being asked to. `problem` is the end of its error output. */
  readonly onExit: (problem: string) => void;
}

export type StartInstance = (
  setup: InstanceSetup,
  events: InstanceEvents,
) => InstanceProcess;

export interface ControllerTimes {
  /** After this without a renewal, others can have the tasks. */
  readonly claimForMs: number;
  readonly renewMs: number;
  /** An instance pauses this long before its claim ends. */
  readonly marginMs: number;
  /** How long the agents still count as running after the last sign of life. */
  readonly activeMs: number;
  readonly tickMs: number;
  /** How long an instance gets to stop its work before its process is ended. */
  readonly interruptMs: number;
  /** How long a minute of idle time is. */
  readonly minuteMs: number;
}

export const CONTROLLER_TIMES: ControllerTimes = {
  claimForMs: 3 * 60_000,
  renewMs: 30_000,
  marginMs: 10_000,
  activeMs: 60_000,
  tickMs: 1000,
  interruptMs: 10_000,
  minuteMs: 60_000,
};

/** The action of a comment that asks for a change to Atelier itself. */
const SELF_DEV = "self-dev-edit";

/** How often to look for the programs that Pi needs, and how often if one is missing. */
const LOOK_FOR_TOOLS_MS = 60_000;
const LOOK_AGAIN_MS = 10_000;

/** After this many failed starts in a row, an agent stops trying. */
const MAX_FAILED_STARTS = 3;

export const STOPPED_BY_USER =
  "You stopped this. Changes made so far stay, and you can send it again.";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The tasks that an instance works on. */
interface Work {
  readonly group: Mutable<Omit<TaskGroup, "tasks">> & {
    tasks: Mutable<GroupTask>[];
  };
  claimId: string;
  signalIds: readonly string[];
  tasks: readonly TaskDelivery[];
  /** What the user typed while it worked on this. */
  readonly messages: UserMessage[];
  /** What its requests cost so far, as far as that is known, in dollars. */
  spent: number;
  /** A higher limit that the user allowed for these tasks. */
  raised?: number;
  /** Why it took the project files, if its tasks did not start with them. */
  place?: "checks" | "changes";
  claimUntil: number;
  renewedAt: number;
  reminded: boolean;
  /** Set if another instance sent this one with a request. There is no claim then. */
  readonly sentBy?: {
    readonly parent: Work;
    readonly answer: (text: string) => void;
    readonly fail: (reason: string) => void;
  };
  /** Set while it looks whether there is an answer. */
  checking?: true;
  /** Set while the instance has to stop. The result for tasks without one. */
  stopping?: { readonly reason: string; readonly result: "skipped" | "failed" };
  /** Set while its end is being saved. */
  ending?: true;
  /** Done when the instance has nothing to do with it any more. */
  readonly over: PromiseWithResolvers<void>;
}

type Instance = Mutable<AgentInstance> & {
  readonly process: InstanceProcess;
  work?: Work;
  gone?: boolean;
  /** What it still has in its context, for replies and bounded warm reuse. */
  context?: {
    readonly threads: Set<string>;
    /** The model, instructions, and tool settings that it was made with. */
    key: string;
    /** What it read, with the revisions. */
    readonly seen: Map<string, string>;
    series?: string;
    contextGroup?: string;
    lastOriginId?: string;
    gitBaseline?: GitBaseline | null;
  };
  /** Set once the instance has reported the skills it loaded at startup. */
  reportedSkills?: true;
  /** Live session context occupancy from `agent_settled`, or `null` if unknown (fail-closed). */
  liveContextTokens: number | null;
  /** The settings that it works with, as far as a reload can change them. */
  loaded: string;
  /** Those that only a new process can change, such as whether it has a shell. */
  readonly startedWith: string;
  /** The extensions of Pi that were on when it started. */
  readonly extensions: string;
  /** Since when it has nothing to do. */
  idleSince: number;
  /** Its key was rejected in the middle of a task, which continues with a new one. */
  waitsForAccess?: true;
};

export interface Controller {
  readonly hear: (name: string, data: unknown) => void;
  readonly onConnection: (connected: boolean) => void;
  readonly state: () => ControllerState;
  /** Ends all instances and gives their tasks back. */
  readonly stop: () => Promise<void>;
}

export function createController(options: {
  readonly app: AppLink;
  /** Null as long as nothing can run an agent. All tasks then stay with the external agent. */
  readonly startInstance: StartInstance | null;
  readonly access: (setup: ControllerSetup) => ModelAccesses;
  /** Whether the project brings skills or MCP servers, which need trust. */
  readonly needsTrust?: (setup: ControllerSetup) => Promise<boolean>;
  readonly servers?: (
    setup: ControllerSetup,
    events: McpEvents,
  ) => McpConnections;
  /** Asks the user in the terminal. The browser asks as well. */
  readonly askForTrust?: (project: string) => void;
  /** The names of the extensions that the user has for Pi. */
  readonly extensions?: () => readonly string[];
  /** Where the server is, for agents that change Atelier itself. */
  readonly appUrl?: string;
  readonly times?: Partial<ControllerTimes>;
  readonly timers?: Timers;
  readonly log?: (text: string) => void;
  /** The files of a folder that changed after a time. Git says so by default. */
  readonly filesChanged?: typeof filesChangedSince;
  /** Without it, all programs that Pi needs count as there. */
  readonly tools?: ToolSearch;
}): Controller {
  const { app, startInstance, timers = TIMERS } = options;
  const { filesChanged = filesChangedSince } = options;
  const log = options.log ?? (() => {});
  const times = { ...CONTROLLER_TIMES, ...options.times };
  let setup: ControllerSetup | undefined;
  let access: ModelAccesses | undefined;
  /** Undefined until somebody looked at the project. */
  let needsTrust: boolean | undefined;
  let wasTrusted: boolean | null = null;
  let servers: McpConnections | undefined;
  /** What the last instance that looked for skills could not read. */
  let knownSkills: readonly string[] = [];
  let skillProblems: readonly string[] = [];
  /** By role, what its last instance could not load of the extensions that were on. */
  const extensionProblems = new Map<
    string,
    { readonly on: string; readonly problems: readonly string[] }
  >();
  /** The extensions of Pi that were reported last. */
  let saidExtensions: string | undefined;
  let stopped = false;
  const instances = new Map<string, Instance>();
  const failedStarts = new Map<string, number>();
  let saidActive = "";
  let saidActiveAt = 0;
  /** The programs that Pi needs and that are not there. Undefined until somebody looked. */
  let missingTools: readonly NeededTool[] | undefined = options.tools
    ? undefined
    : [];
  let lookedAt = Number.NEGATIVE_INFINITY;
  let saidTools = "";

  // --- What others see ---

  /** Why no new task starts. */
  const problems = (): Record<string, string> =>
    setup?.dayProblem
      ? Object.fromEntries(
          activeRoles().map(({ id }) => [id, setup?.dayProblem ?? ""]),
        )
      : roleProblems();

  /** Why a role cannot work at all. */
  const roleProblems = (): Record<string, string> => {
    const found: Record<string, string> = {};
    for (const agent of setup?.roles ?? []) {
      const settings = setup?.settings[agent.id];
      if (!settings?.settings.active) continue;
      const problem =
        access?.problem(agent.id) ??
        settingsProblem(agent, settings, offeredModels(agent.id)) ??
        ((failedStarts.get(agent.id) ?? 0) >= MAX_FAILED_STARTS
          ? `The ${agent.name.toLowerCase()} could not start. The terminal of the controller shows why`
          : undefined) ??
        toolProblem(settings.settings.shell);
      if (problem) found[agent.id] = problem;
    }
    return found;
  };

  const toolProblem = (hasShell: boolean): string | undefined => {
    const missing = toolsFor(hasShell).filter((t) => missingTools?.includes(t));
    return missing.length > 0 && options.tools
      ? missingToolsText(missing, options.tools.system())
      : undefined;
  };

  /** The system does not say when somebody installs a program. */
  const lookForTools = (now: number) => {
    const wait = missingTools?.length === 0 ? LOOK_FOR_TOOLS_MS : LOOK_AGAIN_MS;
    if (!options.tools || now - lookedAt < wait) return;
    lookedAt = now;
    options.tools
      .missing()
      .then((found) => {
        if (stopped || Bun.deepEquals(found, missingTools)) return;
        missingTools = found;
        sayTools();
        publish();
        schedule();
      })
      .catch(report);
  };

  /** Tells the terminal which roles wait for a program. */
  const sayTools = () => {
    if (!missingTools) return;
    const lines = Map.groupBy(activeRoles(), (role) =>
      toolProblem(setup?.settings[role.id]?.settings.shell ?? false),
    );
    const text = [...lines]
      .flatMap(([problem, roles]) =>
        problem
          ? [`${problem}. Waiting: ${roles.map((r) => r.name).join(", ")}.`]
          : [],
      )
      .join("\n");
    if (text === saidTools) return;
    saidTools = text;
    if (text) log(text);
    // Otherwise only the roles that need them are turned off.
    else if (missingTools.length === 0) {
      log("The agents have all programs that they need now.");
    }
  };

  const offeredModels = (roleId: string) =>
    access?.modelsFor(roleId)?.map((m) => m.id) ?? null;

  const state = (): ControllerState => ({
    ...EMPTY_CONTROLLER_STATE,
    mcpServers: servers?.state() ?? [],
    loadProblems: [
      ...new Set([
        ...(servers?.problems() ?? []),
        ...skillProblems,
        // Only as long as the same ones are on.
        ...[...extensionProblems].flatMap(([roleId, { on, problems }]) =>
          on === extensionsOf(roleId) ? problems : [],
        ),
      ]),
    ],
    ...access?.state(),
    trust: trustState(),
    problems: problems(),
    instances: [...instances.values()].map(
      ({
        process: _process,
        work: _work,
        gone: _gone,
        idleSince: _idleSince,
        loaded: _loaded,
        startedWith: _startedWith,
        extensions: _extensions,
        context: _context,
        waitsForAccess: _waitsForAccess,
        ...seen
      }) => seen,
    ),
  });

  const trustState = (): ControllerState["trust"] => {
    if (!needsTrust || !setup) return null;
    if (setup.trusted === null) return "asks";
    return setup.trusted ? "trusted" : "untrusted";
  };

  const publish = () => app.tell("state", state());
  const publishGroup = (work: Work) => app.tell("group", work.group);

  /** What happened while the server was away. */
  const unsent: { readonly name: "entry" | "usage"; readonly data: unknown }[] =
    [];
  const record = (groupId: string, entry: Entry) => {
    unsent.push({ name: "entry", data: { groupId, entry } });
    sendUnsent();
  };
  const sendUnsent = () => {
    if (!app.connected()) return;
    for (const { name, data } of unsent.splice(0)) app.tell(name, data);
  };

  /** The roles that run, so that the server sends their tasks here and not to the external agent. */
  const activeRoles = (): readonly Role[] =>
    startInstance
      ? (setup?.roles ?? []).filter(
          (a) => setup?.settings[a.id]?.settings.active,
        )
      : [];

  let saying: Promise<unknown> | undefined;
  const sayActive = async () => {
    // One after the other, because the server can take longer to save it than a tick.
    while (saying) await saying;
    const found = problems();
    const active = {
      roles: activeRoles().map(({ id }) => ({
        id,
        ...(found[id] ? { problem: found[id] } : {}),
      })),
      instances: [...instances.keys()],
    };
    const text = JSON.stringify(active);
    const now = Date.now();
    if (text === saidActive && now - saidActiveAt < times.activeMs / 3) return;
    const call = app.call("active", { ...active, ttlMs: times.activeMs });
    saying = call.catch(() => {});
    try {
      await call;
    } finally {
      saying = undefined;
    }
    saidActive = text;
    saidActiveAt = now;
  };

  // --- Instances ---

  const start = (role: Role, id: string): Instance | undefined => {
    const settings = setup?.settings[role.id]?.settings;
    if (!setup || !settings || !startInstance) return undefined;
    // There may be new ones.
    findExtensions();
    const instance: Instance = {
      id,
      roleId: role.id,
      status: "starting",
      contextTokens: 0,
      liveContextTokens: 0,
      idleSince: Date.now(),
      loaded: loadedSettings(role.id),
      startedWith: startSettings(role.id),
      extensions: extensionsOf(role.id),
      process: startInstance(
        {
          instanceId: id,
          cwd: setup.cwd,
          role,
          settings,
          trusted: isTrusted(),
          tools: setup.tools,
          resultFields: setup.resultFields,
          helpers: role.answersAgents
            ? []
            : setup.roles.filter((a) => a.answersAgents),
          models: access?.modelsFor(role.id) ?? null,
        },
        {
          hear: (name, data) => {
            if (!instance.gone) onInstance(instance, name, data);
          },
          answer: (name, input) => answer(instance, name, input),
          onExit: (problem) => {
            if (!instance.gone) onCrash(instance, problem);
          },
        },
      ),
    };
    instances.set(id, instance);
    return instance;
  };

  const onInstance = (
    instance: Instance,
    name: keyof FromInstance,
    data: unknown,
  ) => {
    switch (name) {
      case "ready":
        failedStarts.delete(instance.roleId);
        if (instance.status === "starting") {
          instance.status = instance.work ? "working" : "idle";
          if (instance.next === "reload") reload(instance);
        }
        break;
      case "draw":
        app.tell("draw", {
          instanceId: instance.id,
          ...(data as FromInstance["draw"]),
        });
        return;
      case "usage":
        onUsage(instance, data as FromInstance["usage"]);
        return;
      case "action":
        instance.action = (data as FromInstance["action"]).text;
        break;
      case "entry":
        if (instance.work) record(instance.work.group.id, data as Entry);
        return;
      case "skills": {
        const skills = data as FromInstance["skills"];
        knownSkills = skills.names.toSorted();
        skillProblems = skills.problems;
        if (!instance.reportedSkills) {
          instance.reportedSkills = true;
          if (instance.context) {
            instance.context.key = contextKey(instance.roleId);
          }
        }
        saveFound({ skills: skills.names });
        break;
      }
      case "extensions":
        extensionProblems.set(instance.roleId, {
          on: instance.extensions,
          problems: (data as FromInstance["extensions"]).problems,
        });
        break;
      case "context": {
        const { tokens } = data as FromInstance["context"];
        instance.liveContextTokens = tokens;
        instance.contextTokens = tokens ?? 0;
        // Only the person does this while there is no task.
        if (tokens === 0 && !instance.work) delete instance.context;
        break;
      }
      case "shutDown":
        remove(instance).catch(report);
        return;
      case "settled":
        onSettled(instance, data as FromInstance["settled"]).catch(report);
        return;
    }
    publish();
  };

  const place = async (
    work: Work,
    { release, checks }: PlaceCall,
  ): Promise<PlaceAnswer> => {
    if (work.sentBy) {
      return {
        note: "The agent that sent you takes care of the project files.",
      };
    }
    const { claimId } = work;
    if (release) {
      if (work.place !== "checks") return { kept: true };
      delete work.place;
      await app.call("place", { claimId, take: false });
      return {};
    }
    const { had, ...answer } = (await app.call("place", {
      claimId,
      take: true,
    })) as PlaceAnswer & { readonly had?: true };
    if (answer.wait) return answer;
    // It keeps them to the end if it changes something, or if it had them from the start.
    if (!checks) work.place = "changes";
    else if (!had) work.place = "checks";
    return answer;
  };

  const answer = async (
    instance: Instance,
    name: string,
    input: unknown,
  ): Promise<unknown> => {
    const { work } = instance;
    if (name === "finish") {
      if (!work) throw new Error("There is no task to finish.");
      return finish(work, finishCallOf(input as FinishCall), instance);
    }
    if (name === "key") {
      if (!access) throw new Error("There is no key for the models.");
      return access.keyFor(instance.roleId);
    }
    if (name === "message") {
      return message(instance, input as InstanceMessage);
    }
    if (name === "mayAsk") return mayAsk(instance);
    if (name === "mcpToken") return mcpToken(instance, input as McpTokenCall);
    if (name === "raise") {
      return raise(instance, (input as { readonly limit: number }).limit);
    }
    if (name === "ask") return ask(instance, input as AskCall);
    if (name === "keep") return keep(instance, input as KeepCall);
    if (name === "send") return send(instance, input as SendCall);
    // The person chose or typed this in the console.
    if (name === "answer") {
      const own = input as AnswerCall;
      return app.call("answer", { ...own, instance: instance.id });
    }
    if (name === "place") {
      if (!work) throw new Error("There is no task to change files for.");
      return place(work, (input ?? {}) as PlaceCall);
    }
    if (name === "commit") {
      const { take } = input as { readonly take: boolean };
      return app.call("commit", { instance: instance.id, take });
    }
    if (name === "shell") {
      // Without the server, nobody can say whether the role may.
      return app.callWhenBack("shell", { roleId: instance.roleId });
    }
    if (name === "operation" || name === "tool") {
      const result = await app.call(name, {
        ...(input as object),
        messages: work?.messages ?? [],
        taskIds: work ? taskIdsOf(work) : [],
        token: await tokenOf(instance.roleId),
        ...(work && !work.sentBy ? { claimId: work.claimId } : {}),
      });
      if (instance.context) noteRevisions(result, instance.context.seen);
      return result;
    }
    throw new Error(`The controller does not know "${name}".`);
  };

  // --- Who a role is for the server ---

  const tokens = new Map<string, Promise<RoleToken>>();
  /** Its process never gets the token. */
  const tokenOf = async (roleId: string): Promise<string> => {
    const known = await tokens.get(roleId)?.catch(() => null);
    if (known && Date.parse(known.expiresAt) - Date.now() > TOKEN_MARGIN_MS) {
      return known.token;
    }
    const next = app.call("roleToken", {
      roleId,
    }) as Promise<RoleToken>;
    tokens.set(roleId, next);
    return (await next).token;
  };

  // --- Large outputs ---

  /** An output belongs to the tasks that the instance works on when it produces it. */
  const keep = async (
    { id, work }: Instance,
    { save }: KeepCall,
  ): Promise<Kept> => {
    const found = roleProblems();
    const helper = setup?.roles.find(
      (a) =>
        a.answersAgents &&
        setup?.settings[a.id]?.settings.active &&
        !found[a.id],
    );
    const dir = save
      ? await app
          .call("keep", {
            instance: id,
            tasks: work ? [...openTasks(work), ...waitingTasks(work)] : [],
          })
          .catch(report)
      : undefined;
    return {
      ...(helper ? { helper: helper.name.toLowerCase() } : {}),
      ...(typeof dir === "string" ? { dir } : {}),
    };
  };

  // --- Cost ---

  const onUsage = (instance: Instance, usage: RequestUsage) => {
    const { work } = instance;
    const entry: UsageEntry = {
      ...usage,
      roleId: instance.roleId,
      instanceId: instance.id,
      ...(work ? { groupId: work.group.id } : {}),
    };
    unsent.push({ name: "usage", data: entry });
    sendUnsent();
    if (!work) return;
    const { tokens, cost } = work.group;
    work.spent += entry.cost ?? 0;
    if (work.sentBy) work.sentBy.parent.spent += entry.cost ?? 0;
    work.group.cost =
      cost === null || entry.cost === null ? null : cost + entry.cost;
    work.group.tokens = {
      input: tokens.input + entry.input,
      cached: tokens.cached + entry.cached,
      output: tokens.output + entry.output,
    };
    publishGroup(work);
  };

  /** What the tasks may cost. A limit that somebody raised in the settings applies right away. */
  const limitOf = ({ roleId, work }: Instance): number | null => {
    const limit = setup?.settings[roleId]?.settings.costLimit ?? null;
    return limit === null ? null : Math.max(limit, work?.raised ?? 0);
  };

  const mayAsk = (instance: Instance): MayAsk => {
    const { work } = instance;
    const limit = limitOf(instance);
    if (!work || limit === null || work.spent < limit) return {};
    if (work.sentBy) {
      // The agent that sent it can go on without it, so nobody has to be asked.
      const reason = `It reached its limit of $${limit.toFixed(2)}.`;
      stopWork(instance, { reason, result: "failed" }).catch(report);
      return { over: { limit, spent: work.spent } };
    }
    if (instance.atLimit === undefined) {
      record(work.group.id, {
        kind: "note",
        text: `Stopped at the limit of $${limit.toFixed(2)}`,
      });
    }
    instance.atLimit = limit;
    instance.status = "waiting";
    instance.action = `Reached its limit of $${limit.toFixed(2)}`;
    publish();
    return { over: { limit, spent: work.spent } };
  };

  /** Lets an instance go on if its tasks may cost more now. */
  const checkLimit = (instance: Instance) => {
    if (instance.atLimit === undefined || !instance.work) return;
    const limit = limitOf(instance);
    if (limit !== null && instance.work.spent >= limit) return;
    delete instance.atLimit;
    delete instance.action;
    instance.status = "working";
    record(instance.work.group.id, {
      kind: "note",
      text:
        limit === null
          ? "Goes on without a limit"
          : `Goes on, with a limit of $${limit.toFixed(2)}`,
    });
    instance.process.tell("goOn", null);
    publish();
  };

  const raise = (instance: Instance, limit: number) => {
    if (!instance.work || !(limit > instance.work.spent)) {
      throw new Error("The new limit has to be higher than the cost so far.");
    }
    instance.work.raised = limit;
    checkLimit(instance);
  };

  // --- Results ---

  interface FinishCall {
    readonly taskIds: readonly string[];
    readonly result: "done" | "failed" | "skipped" | "waiting";
    readonly summary?: string;
    readonly next?: string;
    readonly about?: readonly string[];
    readonly resultFields?: Readonly<Record<string, unknown>>;
    readonly waitsFor?: { readonly collection: string; readonly id: string };
    readonly alsoWaitsFor?: readonly {
      readonly collection: string;
      readonly id: string;
    }[];
  }

  /** The tool has one parameter for each result field. The server takes them together. */
  const finishCallOf = (input: FinishCall): FinishCall => {
    const given = (setup?.resultFields ?? []).flatMap(({ name }) => {
      const value = (input as unknown as Record<string, unknown>)[name];
      return value === undefined ? [] : [[name, value] as const];
    });
    return given.length > 0
      ? { ...input, resultFields: Object.fromEntries(given) }
      : input;
  };

  /** Waits for the server if it is away. A result must not get lost. */
  const callUntilAnswered = async (name: string, input: unknown) => {
    for (;;) {
      try {
        return { answer: await app.call(name, input), again: false };
      } catch (error) {
        if (!(error instanceof DisconnectedError) || stopped) throw error;
        while (!app.connected() && !stopped) await timers.sleep(50);
      }
    }
  };

  const mark = (
    work: Work,
    taskIds: readonly string[],
    status: GroupTask["status"],
  ) => {
    for (const task of work.group.tasks) {
      if (task.id && taskIds.includes(task.id)) task.status = status;
    }
  };

  const finish = async (work: Work, call: FinishCall, instance?: Instance) => {
    const unknown = call.taskIds.find(
      (id) =>
        !openTasks(work).includes(id) &&
        !(work.stopping && waitingTasks(work).includes(id)),
    );
    if (unknown) throw new Error(`You have no open task "${unknown}".`);
    const input = {
      ...call,
      claimId: work.claimId,
      claimForMs: times.claimForMs,
    };
    let outcome: unknown;
    try {
      outcome = (await callUntilAnswered("finish", input)).answer;
    } catch (error) {
      // The first try can have arrived although its answer did not.
      if (!/already has a result/.test(getErrorMessage(error))) throw error;
    }
    record(
      work.group.id,
      call.result === "waiting"
        ? { kind: "note", text: "Waits for your answer" }
        : {
            kind: "result",
            status: call.result === "skipped" ? "closed" : call.result,
            // The answer to a message is in the record already.
            text: areMessages(work, call.taskIds) ? "" : (call.summary ?? ""),
          },
    );
    const status = { skipped: "closed" as const };
    mark(
      work,
      call.taskIds,
      call.result === "skipped" ? status.skipped : call.result,
    );
    work.claimUntil = Date.now() + times.claimForMs;
    if (instance) sendClaim(instance);
    publishGroup(work);
    schedule();
    return outcome;
  };

  /** Tasks that wait for an answer of the user. */
  const waitingTasks = (work: Work): string[] =>
    work.group.tasks.flatMap((t) =>
      t.id && t.status === "waiting" ? [t.id] : [],
    );

  const ask = async (instance: Instance, call: AskCall): Promise<AskResult> => {
    const { work } = instance;
    if (!work) throw new Error("There is no task to ask for.");
    if (work.sentBy) {
      throw new Error(
        "You were sent by another agent, so say in your answer what is missing.",
      );
    }
    const open = openTasks(work);
    const others = open.filter((id) => !call.taskIds.includes(id));
    if (others.length > 0) {
      throw new Error(
        `First finish ${others.join(", ")}, or ask for all of them together.`,
      );
    }
    const saved = (
      await callUntilAnswered("ask", {
        ...call,
        claimId: work.claimId,
        claimForMs: times.claimForMs,
      })
    ).answer as AskResult;
    const { request, more = [], answer } = saved;
    for (const one of [request, ...more.map((m) => m.request)]) {
      record(work.group.id, {
        kind: "request",
        text: [one.title, one.text].join("\n\n"),
        options: one.options.map((o) => o.label),
        // With several requests, their answers come together at the end.
        ...(answer && more.length === 0 ? { answer } : {}),
      });
    }
    if (answer && more.length > 0) {
      record(work.group.id, { kind: "user", text: answer });
    }
    if (answer) return saved;
    mark(work, call.taskIds, "waiting");
    work.group.status = "waiting";
    instance.status = "waiting";
    instance.action = `Waits for your answer: ${request.title}${more.length > 0 ? ` and ${more.length} more` : ""}`;
    publishGroup(work);
    publish();
    return saved;
  };

  /** Takes the tasks of an instance back if their awaited record has a reply now. */
  const checkAnswer = async (instance: Instance) => {
    const { work } = instance;
    const waiting = work ? waitingTasks(work) : [];
    if (!work || work.stopping || work.checking || waiting.length === 0) return;
    work.checking = true;
    try {
      const {
        work: claimed,
        answer: text = "",
        withdrawn,
      } = (await app.call("continue", {
        agent: instance.roleId,
        instance: instance.id,
        claimForMs: times.claimForMs,
        taskIds: waiting,
      })) as {
        readonly work?: ClaimedWork;
        readonly answer?: string;
        readonly withdrawn?: string | null;
      };
      if (instance.work !== work || work.stopping) return;
      if (withdrawn) {
        mark(work, waiting, "closed");
        work.group.reason = withdrawn;
        await stopWork(instance, { reason: withdrawn, result: "skipped" });
        return;
      }
      if (!claimed) return;
      work.claimId = claimed.claimId;
      work.claimUntil = claimEnd(claimed);
      work.renewedAt = Date.now();
      mark(work, waiting, "open");
      work.group.status = "running";
      instance.status = "working";
      delete instance.action;
      record(work.group.id, { kind: "user", text });
      sendClaim(instance);
      instance.process.tell("answered", { text });
      publishGroup(work);
      publish();
    } finally {
      delete work.checking;
    }
  };

  /** For these, the end of the turn is the result. */
  const areMessages = (work: Work, taskIds: readonly string[]) =>
    taskIds.every((id) =>
      work.tasks.some((t) => t.id === id && t.action === MESSAGE_ACTION),
    );

  const openTasks = (work: Work): string[] =>
    work.group.tasks.flatMap((t) =>
      t.id && t.status === "open" ? [t.id] : [],
    );

  const onSettled = async (
    instance: Instance,
    settled: FromInstance["settled"],
  ) => {
    const { aborted, text, error, rejectedKey, noAccess } = settled;
    const { work } = instance;
    if (!work) return;
    if (work.sentBy && !work.stopping) {
      const replaced =
        rejectedKey && (await access?.reject(instance.roleId, rejectedKey));
      if (instance.work !== work || instance.gone) return;
      if (replaced) {
        instance.process.tell("resume", null);
        return;
      }
      const reason = aborted
        ? "The user stopped it."
        : (rejectedKey ?? noAccess)
          ? "It has no access to its model."
          : (error ?? (text.trim() ? undefined : "It did not answer."));
      if (reason === undefined) {
        for (const task of work.group.tasks) task.status = "done";
        work.sentBy.answer(text.trim());
      } else {
        work.stopping = { reason, result: aborted ? "skipped" : "failed" };
      }
    }
    if ((rejectedKey ?? noAccess) && !work.stopping && !aborted) {
      const replaced =
        rejectedKey && (await access?.reject(instance.roleId, rejectedKey));
      if (instance.work !== work || instance.gone) return;
      if (replaced) {
        instance.process.tell("resume", null);
        return;
      }
      instance.waitsForAccess = true;
      instance.status = "waiting";
      instance.action = "Waits for access to the models";
      publish();
      return;
    }
    const open = openTasks(work);
    if (!work.stopping && open.length > 0) {
      if (!aborted && !error && areMessages(work, open)) {
        await finish(work, {
          taskIds: open,
          result: "done",
          summary: text.trim().slice(0, MAX_ANSWER) || "Done.",
        });
      } else if (aborted) {
        work.stopping = { reason: STOPPED_BY_USER, result: "skipped" };
      } else if (error) {
        work.stopping = { reason: error, result: "failed" };
      } else if (!work.reminded) {
        work.reminded = true;
        instance.process.tell("remind", { text: reminder(open) });
        return;
      } else {
        work.stopping = {
          reason: text.trim() || "The agent ended without a result.",
          result: "failed",
        };
      }
    }
    if (aborted && waitingTasks(work).length > 0) {
      work.stopping ??= { reason: STOPPED_BY_USER, result: "skipped" };
    }
    await endWork(instance, work);
  };

  /** Saves a result for what is still open, and makes the instance free. */
  const endWork = async (instance: Instance, work: Work) => {
    if (work.ending || instance.work !== work) return work.over.promise;
    work.ending = true;
    const { stopping } = work;
    if (stopping) work.sentBy?.fail(stopping.reason);
    await stopHelpers(work).catch(report);
    const open = [
      ...openTasks(work),
      // If the instance only disappeared, the task goes on with the answer somewhere else.
      ...(stopping?.result === "skipped" ? waitingTasks(work) : []),
    ];
    if (stopping && open.length > 0) {
      await finish(work, {
        taskIds: open,
        result: stopping.result,
        summary: stopping.reason,
      }).catch(report);
      work.group.reason = stopping.reason;
    }
    // Withdrawn tasks keep the project files until the agent has really stopped.
    await callUntilAnswered(
      "free",
      work.tasks.map((t) => t.id),
    ).catch(report);
    const { tasks } = work.group;
    if (waitingTasks(work).length > 0) {
      work.group.reason =
        "The instance is gone. Another one continues once you answer.";
    }
    if (work.sentBy && stopping) {
      work.group.reason = stopping.reason;
      for (const task of tasks) {
        task.status = stopping.result === "failed" ? "failed" : "closed";
      }
    }
    work.group.status = tasks.some((t) => t.status === "failed")
      ? "failed"
      : tasks.some((t) => t.status !== "done")
        ? "closed"
        : "done";
    work.group.endedAt = Date.now();
    if (instance.context && setup?.cwd) {
      instance.context.gitBaseline = await captureGitBaseline(setup.cwd);
    }
    delete instance.work;
    delete instance.groupId;
    delete instance.action;
    delete instance.atLimit;
    setPaused(instance, false);
    delete instance.waitsForAccess;
    instance.status = "idle";
    instance.idleSince = Date.now();
    if (instance.next === "reload") reload(instance);
    if (instance.next === "restart") remove(instance).catch(report);
    work.over.resolve();
    publishGroup(work);
    publish();
    schedule();
  };

  /** Stops what an instance does now. Done when it and its commands have stopped. */
  const stopWork = async (
    instance: Instance,
    stopping: NonNullable<Work["stopping"]>,
  ) => {
    const { work } = instance;
    if (!work) return;
    work.stopping ??= stopping;
    if (instance.paused) setPaused(instance, false);
    instance.process.tell("interrupt", null);
    void stopHelpers(work).catch(report);
    await Promise.race([work.over.promise, timers.sleep(times.interruptMs)]);
    if (instance.work === work) await remove(instance);
  };

  /** Ends the process of an instance, and then what it was working on. */
  const remove = async (instance: Instance) => {
    if (instance.gone) return;
    instance.gone = true;
    setPaused(instance, false);
    if (instance.work) void stopHelpers(instance.work).catch(report);
    await instance.process.quit();
    // It can have ended in the middle of a commit.
    app.call("commit", { instance: instance.id, take: false }).catch(() => {});
    if (instance.work) {
      instance.work.stopping ??= { reason: STOPPED_BY_USER, result: "skipped" };
      await endWork(instance, instance.work);
    }
    instances.delete(instance.id);
    if (instance.next === "restart") replace(instance);
    publish();
    schedule();
  };

  /** Starts a new process with the name of one that is gone. */
  const replace = ({ id, roleId }: Instance) => {
    const agent = activeRoles().find((a) => a.id === roleId);
    const max = setup?.settings[roleId]?.settings.max ?? 0;
    if (stopped || !agent || roleProblems()[roleId]) return;
    if (instances.has(id) || instancesOf(roleId).length >= max) return;
    start(agent, id);
  };

  /** Replaces its process. A working instance does it afterwards, unless it has to be now. */
  const restart = async (instance: Instance, now = false) => {
    if (instance.gone) return;
    instance.next = "restart";
    publish();
    if (instance.work) {
      // It can have a task before it has started.
      if (now) {
        await stopWork(instance, {
          reason:
            "You restarted the agent. Changes made so far stay, and you can send this again.",
          result: "skipped",
        });
      }
    } else if (["idle", "starting"].includes(instance.status)) {
      await remove(instance);
    }
  };

  const onCrash = (instance: Instance, problem: string) => {
    log(`${instance.id} ended unexpectedly. ${problem}`.trim());
    if (instance.status === "starting") {
      const { roleId } = instance;
      failedStarts.set(roleId, (failedStarts.get(roleId) ?? 0) + 1);
    }
    if (instance.work) {
      instance.work.stopping ??= {
        reason: "The instance ended unexpectedly.",
        result: "failed",
      };
    }
    remove(instance).catch(report);
  };

  // --- Agents that others send with a request ---

  const helpersOf = (work: Work | undefined): Instance[] =>
    work
      ? [...instances.values()].filter((i) => i.work?.sentBy?.parent === work)
      : [];

  const stopHelpers = async (work: Work) => {
    await Promise.all(
      helpersOf(work).map((helper) =>
        stopWork(helper, {
          reason: "The agent that sent it stopped.",
          result: "skipped",
        }),
      ),
    );
  };

  /** Runs even if the maximum is reached, so that the agent never waits for a free one. */
  const send = async (
    { roleId, work: parent }: Instance,
    { roleId: helperId, request }: SendCall,
  ): Promise<string> => {
    const find = (id: string) => setup?.roles.find((a) => a.id === id);
    const agent = find(helperId);
    if (!agent?.answersAgents || find(roleId)?.answersAgents) {
      throw new Error("You cannot send this agent.");
    }
    if (!parent || parent.stopping) throw new Error("There is no task for it.");
    const name = agent.name.toLowerCase();
    const without = (reason: string) =>
      new Error(
        `The ${name} did not answer. ${reason.replace(/\.?$/, ".")} Go on without it, and keep outputs short, for example by searching in them.`,
      );
    const problem = setup?.settings[helperId]?.settings.active
      ? roleProblems()[helperId]
      : `The ${name} is turned off`;
    if (problem) throw without(problem);
    const free = instancesOf(helperId).find(
      (i) => i.status === "idle" && isFree(i) && i.id !== reserved,
    );
    const instance = free ?? start(agent, newId(helperId));
    if (!instance) throw without("It could not start");

    let settle: Pick<NonNullable<Work["sentBy"]>, "answer" | "fail"> = {
      answer: () => {},
      fail: () => {},
    };
    const answered = new Promise<string>((answer, reject) => {
      settle = { answer, fail: (reason) => reject(without(reason)) };
    });
    const title = request.trim().split("\n")[0]?.slice(0, 100) ?? "";
    const origin = `Sent by the ${find(roleId)?.name.toLowerCase()}`;
    const { group } = beginWork(instance, {
      claimId: "",
      signalIds: [],
      tasks: [],
      claimUntil: Number.MAX_SAFE_INTEGER,
      sentBy: { parent, ...settle },
      group: { title, origin, parentId: parent.group.id },
      steps: [{ label: title, status: "open" }],
    });
    delete instance.context;
    record(group.id, { kind: "task", title, origin, text: request });
    instance.process.tell("task", {
      prompt: sentPrompt(request),
      fresh: true,
    });
    const remember = (answer: string) =>
      record(parent.group.id, {
        kind: "helper",
        name: agent.name,
        request,
        groupId: group.id,
        answer,
      });
    try {
      const answer = await answered;
      remember(answer);
      return answer;
    } catch (error) {
      remember(getErrorMessage(error));
      throw error;
    }
  };

  // --- Claims ---

  /** The tasks that work is for. Work that another instance asked for is for those of that one. */
  const taskIdsOf = ({ sentBy, tasks }: Work): readonly string[] =>
    sentBy ? taskIdsOf(sentBy.parent) : tasks.map((t) => t.id);

  const sendClaim = (instance: Instance) => {
    if (instance.work) {
      instance.process.tell("claim", {
        until: instance.work.claimUntil - times.marginMs,
        taskIds: taskIdsOf(instance.work),
      });
    }
  };

  const setPaused = (instance: Instance, paused: boolean) => {
    if (Boolean(instance.paused) === paused) return;
    if (paused) instance.paused = true;
    else delete instance.paused;
    instance.process.freeze(paused);
    for (const helper of helpersOf(instance.work)) setPaused(helper, paused);
    publish();
  };

  /** The server is gone for good, maybe because of what an agent changed. Somebody has to know. */
  const nameChanges = async (instance: Instance) => {
    const since = instance.work?.group.startedAt;
    if (!since || !setup) return;
    const dirs = new Set([setup.cwd]);
    if (
      setup.sourceDir &&
      instance.work?.tasks.some((t) => t.action === SELF_DEV)
    ) {
      dirs.add(setup.sourceDir);
    }
    const files = (
      await Promise.all(
        [...dirs].map(async (dir) =>
          (await filesChanged(dir, since)).map((f) => join(dir, f)),
        ),
      )
    ).flat();
    log(
      `${instance.id} pauses, because the Atelier server is away for too long. ${
        files.length > 0
          ? `These files changed while it worked:\n${files.map((f) => `  ${f}`).join("\n")}`
          : "No file changed while it worked."
      }`,
    );
  };

  /** Asks whether the tasks are still there, and extends the claim if `renew` is set. */
  const hold = async (instance: Instance, renew: boolean) => {
    const { work } = instance;
    const open = work ? openTasks(work) : [];
    if (!work || work.stopping || open.length === 0) return;
    const before = Date.now();
    const { tasks, until } = (await app.call("hold", {
      claimId: work.claimId,
      signalIds: work.signalIds,
      taskIds: open,
      ...(renew ? { claimForMs: times.claimForMs } : {}),
    })) as { readonly tasks: readonly HeldTask[]; readonly until?: string };
    if (instance.work !== work || work.stopping) return;
    const lost = tasks.filter((t) => !t.held && openTasks(work).includes(t.id));
    if (lost.length > 0) {
      // The agent keeps the others. It learns that these are gone when it finishes them.
      const all = lost.length === openTasks(work).length;
      if (all) {
        const reason = lost[0]?.reason ?? "This was withdrawn.";
        work.group.reason = reason;
        for (const task of lost) mark(work, [task.id], "closed");
        await stopWork(instance, { reason, result: "skipped" });
        return;
      }
    }
    if (until) {
      work.renewedAt = before;
      work.claimUntil = Date.parse(until);
      sendClaim(instance);
      setPaused(instance, false);
    }
  };

  const tick = () => {
    const now = Date.now();
    for (const instance of instances.values()) {
      const { work } = instance;
      if (!work) continue;
      // One that stops has to run until it has stopped.
      if (!work.stopping && now > work.claimUntil - times.marginMs) {
        if (openTasks(work).length > 0) {
          if (!instance.paused && !app.connected()) {
            nameChanges(instance).catch(report);
          }
          setPaused(instance, true);
        } else if (waitingTasks(work).length > 0) continue;
        // Everything has a result, so nothing that it still does belongs to a task.
        else {
          stopWork(instance, { reason: "", result: "skipped" }).catch(report);
        }
      }
      if (app.connected() && now - work.renewedAt > times.renewMs) {
        // Do not ask again before this one is answered.
        work.renewedAt = now;
        hold(instance, true).catch(ignoreDisconnect);
      }
    }
    lookForTools(now);
    fitPool(now);
    if (app.connected() && setup && !saying) {
      sayActive().catch(ignoreDisconnect);
    }
  };
  const stopTicking = timers.every(times.tickMs, tick);

  const report = (error: unknown) => {
    if (!(error instanceof DisconnectedError)) log(getErrorMessage(error));
  };
  const ignoreDisconnect = report;

  // --- Handing out tasks ---

  const claimEnd = ({ signal, claimId }: ClaimedWork) =>
    Date.parse(
      signal.tasks.find((t) => t.claimId === claimId)?.claimExpiresAt ?? "",
    ) || Date.now() + times.claimForMs;

  const newWork = (instance: Instance, claimed: Claimed): Work => {
    const works = [claimed, ...claimed.together];
    const tasks = works.flatMap((w) => w.tasks);
    const titles = tasks.map(describeTask);
    return beginWork(instance, {
      claimId: claimed.claimId,
      signalIds: works.map((w) => w.signal.id),
      tasks,
      claimUntil: claimEnd(claimed),
      group: {
        title: titles[0]?.title ?? "",
        origin: titles[0]?.origin ?? "",
      },
      steps: tasks.map(({ id }, i) => ({
        id,
        label: titles[i]?.title ?? "",
        status: "open",
      })),
    });
  };

  const beginWork = (
    instance: Instance,
    {
      group,
      steps,
      ...own
    }: Pick<
      Work,
      "claimId" | "signalIds" | "tasks" | "claimUntil" | "sentBy"
    > & {
      readonly group: Pick<TaskGroup, "title" | "origin" | "parentId">;
      readonly steps: Mutable<GroupTask>[];
    },
  ): Work => {
    const now = Date.now();
    const work: Work = {
      ...own,
      messages: [],
      spent: 0,
      renewedAt: now,
      reminded: false,
      over: Promise.withResolvers(),
      group: {
        ...group,
        id: `run-${crypto.randomUUID().slice(0, 8)}`,
        roleId: instance.roleId,
        status: "running",
        instanceId: instance.id,
        tasks: steps,
        startedAt: now,
        tokens: { input: 0, cached: 0, output: 0 },
        cost: 0,
      },
    };
    instance.work = work;
    instance.groupId = work.group.id;
    if (instance.status !== "starting") instance.status = "working";
    sendClaim(instance);
    publishGroup(work);
    publish();
    return work;
  };

  /** Whether reusing this instance's context is still within its token budget (fail-closed). */
  const isEconomical = (i: Instance, incomingPromptChars = 0): boolean => {
    if (i.liveContextTokens === null) return false;
    const settings = setup?.settings[i.roleId]?.settings;
    const configured = settings?.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS;
    const modelInfo = settings?.model
      ? access?.modelsFor(i.roleId)?.find((m) => m.id === settings.model)
      : undefined;
    const modelLimit =
      modelInfo?.contextWindow && modelInfo.contextWindow > 16_384
        ? modelInfo.contextWindow - 16_384
        : undefined;
    const limit =
      modelLimit !== undefined ? Math.min(configured, modelLimit) : configured;
    const incomingEstimate = Math.ceil(incomingPromptChars / 4);
    return i.liveContextTokens + incomingEstimate < limit;
  };

  /** Continues a known thread or compatible task of the same series, or starts fresh. */
  const assign = async (instance: Instance, claimed: Claimed) => {
    const { context } = instance;
    const allTasks = [claimed, ...claimed.together].flatMap((w) => w.tasks);
    const threads = allTasks.flatMap((t) => threadOf(t) ?? []);
    const needsFreshContext = allTasks.some(
      (t) =>
        setup?.roles.find((r) => r.id === (t.effectiveRole ?? instance.roleId))
          ?.freshContext,
    );
    const threadMatch =
      !needsFreshContext &&
      hasContext(instance) &&
      threads.some((t) => context?.threads.has(t));
    const warmMatch =
      !needsFreshContext &&
      !threadMatch &&
      hasContext(instance) &&
      context?.series !== undefined &&
      allTasks.length > 0 &&
      allTasks.every((t) => t.series === context.series) &&
      allTasks.some(
        (t) =>
          (context.contextGroup !== undefined &&
            t.contextGroup === context.contextGroup) ||
          (context.lastOriginId !== undefined &&
            (t.dependsOn?.includes(context.lastOriginId) ?? false)),
      );
    const work = newWork(instance, claimed);
    const { tasks, group } = work;
    const promptBody = promptFor(tasks, aboutSelfDev(), true);
    let known: Instance["context"] | undefined = threadMatch
      ? context
      : undefined;
    let projectFilesChanged: readonly string[] = [];
    if (warmMatch && context && isEconomical(instance, promptBody.length)) {
      if (setup?.cwd) {
        const diff = context.gitBaseline
          ? await diffGitBaseline(setup.cwd, context.gitBaseline)
          : { valid: false as const };
        if (diff.valid) {
          known = context;
          projectFilesChanged = diff.changed;
        }
      } else {
        known = context;
      }
      if (instance.work !== work || work.stopping) return;
    }
    const primary = tasks[0];
    instance.context = known ?? {
      threads: new Set(),
      key: contextKey(instance.roleId),
      seen: new Map(),
    };
    if (primary?.series) instance.context.series = primary.series;
    else delete instance.context.series;
    if (primary?.contextGroup)
      instance.context.contextGroup = primary.contextGroup;
    else delete instance.context.contextGroup;
    if (primary?.origin && primary.series)
      instance.context.lastOriginId = primary.origin.id;
    else delete instance.context.lastOriginId;
    for (const thread of threads) instance.context.threads.add(thread);
    for (const task of tasks) {
      record(group.id, {
        kind: "task",
        ...describeTask(task),
        text: task.message,
      });
    }
    let before = "";
    if (known) {
      record(group.id, {
        kind: "note",
        text: threadMatch
          ? "Continues the conversation"
          : "Continues with warm context",
      });
      const changed = (await callUntilAnswered(
        "changed",
        Object.fromEntries(known.seen),
      )
        .then((r) => r.answer)
        .catch(() => [...known.seen.keys()])) as readonly string[];
      // Those of finished tasks are deleted.
      const expired = setup?.roles.find((a) => a.id === instance.roleId)
        ?.answersAgents
        ? ""
        : " Full outputs that Atelier saved for earlier tasks may be gone.";
      const filesNote =
        projectFilesChanged.length > 0
          ? ` Project files changed since your last task: ${projectFilesChanged.join(", ")}. Re-read them before editing.`
          : "";
      before = `${changedSince(changed)}${filesNote}${expired}\n\n`;
      for (const id of changed) known.seen.delete(id);
      // The user can have stopped it meanwhile.
      if (instance.work !== work || work.stopping) return;
    }
    instance.process.tell("task", {
      prompt: before + promptFor(tasks, aboutSelfDev(), known !== undefined),
      fresh: !known,
    });
  };

  /** What a context depends on. With another model, instructions, or tool settings, it is of no use. */
  const contextKey = (roleId: string) => {
    const agent = setup?.roles.find((a) => a.id === roleId);
    const settings = setup?.settings[roleId]?.settings;
    return JSON.stringify([
      agent?.systemInstructions,
      settings?.additionalInstructions,
      settings?.model,
      settings?.shell,
      settings?.extensionsOn.toSorted(),
      settings?.skillsOff.toSorted(),
      knownSkills,
    ]);
  };

  /** Whether an instance can continue with what it knows. */
  const hasContext = (i: Instance, now = Date.now()) => {
    const minutes = setup?.settings[i.roleId]?.settings.idleMinutes ?? 0;
    return (
      i.context !== undefined &&
      i.context.key === contextKey(i.roleId) &&
      now - i.idleSince < minutes * times.minuteMs
    );
  };

  const aboutSelfDev = () =>
    setup?.sourceDir
      ? `This is about Atelier itself, and not about the project. The source of Atelier is in ${setup.sourceDir}. Change it there, and follow the instructions of that folder, such as its AGENTS.md. After each change, check that the server still answers${options.appUrl ? ` at ${options.appUrl}` : ""}. If it does not, repair that first, because without the server you soon have to pause and cannot save a result.`
      : "This is about Atelier itself. It runs as a standalone program here, so its source is not on this machine. Say that in the result, and do not change the project for it.";

  /**
   * Something that the user typed. It belongs to the current tasks. If there are none, or all of
   * them have a result, it is a task of its own.
   */
  const message = async (
    instance: Instance,
    { text, idle }: InstanceMessage,
  ) => {
    // The last result is still being saved.
    const end = Date.now() + times.interruptMs;
    while (
      idle &&
      instance.work &&
      openTasks(instance.work).length === 0 &&
      Date.now() < end
    ) {
      await timers.sleep(20);
    }
    if (idle && (instance.work || instance.status !== "idle")) {
      throw new Error("A task just started here. Send it again in a moment.");
    }
    const remember = (work: Work) => {
      record(work.group.id, { kind: "user", text });
      const id = `${work.group.id}.${work.messages.length + 1}`;
      // The server knows who typed in this console just now.
      app.tell("typed", { instance: instance.id, messageId: id });
      work.messages.push({
        id,
        text,
        at: new Date().toISOString(),
      });
    };
    const { work } = instance;
    if (work && (work.stopping || work.sentBy || openTasks(work).length > 0)) {
      remember(work);
      return;
    }
    if (!work) instance.status = "working";
    let claimed: Claimed;
    try {
      claimed = (await app.call("message", {
        text,
        agent: instance.roleId,
        instance: instance.id,
        claimForMs: times.claimForMs,
      })) as Claimed;
    } catch (error) {
      if (!work) instance.status = "idle";
      throw error;
    }
    if (!work) {
      instance.context ??= {
        threads: new Set(),
        key: contextKey(instance.roleId),
        seen: new Map(),
      };
      remember(newWork(instance, claimed));
      return;
    }
    const now = Date.now();
    work.claimId = claimed.claimId;
    work.claimUntil = claimEnd(claimed);
    work.renewedAt = now;
    work.signalIds = [...work.signalIds, claimed.signal.id];
    work.tasks = [...work.tasks, ...claimed.tasks];
    work.group.tasks.push(
      ...claimed.tasks.map((task) => ({
        id: task.id,
        label: describeTask(task).title,
        status: "open" as const,
      })),
    );
    remember(work);
    sendClaim(instance);
    publishGroup(work);
  };

  // --- The number of instances ---

  /** The instance that gets the next task. It must not stop meanwhile. */
  let reserved: string | undefined;

  const instancesOf = (roleId: string) =>
    [...instances.values()].filter((i) => i.roleId === roleId);

  const isFree = (i: Instance) =>
    !i.work && !i.gone && (i.status === "idle" || i.status === "starting");

  /** Two roles can have the same short name. Then they share the numbers. */
  const newId = (roleId: string) => {
    for (let n = 1; ; n++) {
      const id = `${shortName(roleId)}-${n}`;
      if (!instances.has(id)) return id;
    }
  };

  /** The instance for the next task, which can be one that does not run yet. */
  const nextInstance = (role: Role): string | undefined => {
    const max = setup?.settings[role.id]?.settings.max ?? 0;
    const own = instancesOf(role.id);
    const free = own.filter(isFree);
    if (own.length - free.length >= max) return undefined;
    // One that is ready answers sooner, and the first one is used most, so the others can stop.
    const empty = free.filter((i) => !hasContext(i));
    const next = empty.find((i) => i.status === "idle") ?? empty[0];
    if (next) return next.id;
    if (own.length < max) return newId(role.id);
    // A reply could still come for each of the others, so take the one that waits longest.
    return free.sort((a, b) => a.idleSince - b.idleSince)[0]?.id;
  };

  /** Starts what is missing for the minimum, and stops what is idle for too long. */
  const fitPool = (now: number) => {
    if (!setup || !startInstance || stopped || !missingTools) return;
    const found = roleProblems();
    for (const agent of setup.roles) {
      const settings = setup.settings[agent.id]?.settings;
      if (!settings) continue;
      const { active, idleMinutes } = settings;
      const min = active ? settings.min : 0;
      const max = active ? settings.max : 0;
      for (const instance of instancesOf(agent.id)) {
        if (!instance.context || !isFree(instance)) continue;
        if (hasContext(instance, now) || instance.id === reserved) continue;
        // Sending it again would only cost something.
        delete instance.context;
        instance.contextTokens = 0;
        instance.liveContextTokens = 0;
        instance.process.tell("clear", null);
      }
      let count = instancesOf(agent.id).length;
      // The last one that started stops first. A running task always goes on.
      for (const instance of instancesOf(agent.id).reverse()) {
        if (count <= min) break;
        if (!isFree(instance) || instance.id === reserved) continue;
        const idle = now - instance.idleSince >= idleMinutes * times.minuteMs;
        if (count > max || (idle && instance.status === "idle")) {
          remove(instance).catch(report);
          count--;
        }
      }
      // Without a connection, nobody can see or use a new one.
      if (found[agent.id] || !app.connected()) continue;
      for (; count < min; count++) start(agent, newId(agent.id));
    }
  };

  const startOne = (roleId: string) => {
    const agent = activeRoles().find((a) => a.id === roleId);
    const max = setup?.settings[roleId]?.settings.max ?? 0;
    if (!agent || !missingTools || roleProblems()[roleId]) return;
    if (instancesOf(roleId).length >= max) return;
    start(agent, newId(roleId));
    publish();
    schedule();
  };

  let scheduling = false;
  let again = false;
  const schedule = () => {
    again = true;
    if (scheduling || stopped || !missingTools) return;
    scheduling = true;
    void (async () => {
      while (again && !stopped && app.connected() && setup) {
        again = false;
        // The server only gives tasks to agents that it knows to be running.
        await sayActive();
        const found = problems();
        for (const agent of activeRoles()) {
          if (found[agent.id]) continue;
          // Each agent gets one task in a round, so that none waits for all tasks of another.
          if (
            (await claimReply(agent)) ||
            (await claimWarm(agent)) ||
            (await claimNext(agent))
          ) {
            again = true;
            await sayActive();
          }
        }
      }
    })()
      .catch(report)
      .finally(() => {
        scheduling = false;
        reserved = undefined;
      });
  };

  const claimFor = async (
    role: Role,
    id: string,
    threads: Pick<InstanceClaimant, "threads" | "notThreads" | "affinity">,
  ): Promise<boolean> => {
    reserved = id;
    const claimed = (await app.call("claim", {
      agent: role.id,
      instance: id,
      claimForMs: times.claimForMs,
      ...threads,
    } satisfies Omit<InstanceClaimant, "initiativeId"> & {
      readonly claimForMs: number;
    })) as Claimed | null;
    if (!claimed) return false;
    const instance = instances.get(id) ?? start(role, id);
    if (instance && isFree(instance)) await assign(instance, claimed);
    else await giveBack(claimed);
    return true;
  };

  /** The threads that an instance can continue. */
  const threadsOf = (instance: Instance) =>
    hasContext(instance) ? [...(instance.context?.threads ?? [])] : [];

  /** A reply goes to the instance that still knows the thread. */
  const claimReply = async (role: Role): Promise<boolean> => {
    for (const instance of instancesOf(role.id)) {
      const threads = threadsOf(instance);
      if (!isFree(instance) || threads.length === 0) continue;
      if (await claimFor(role, instance.id, { threads })) return true;
    }
    return false;
  };

  /** A compatible task in the same series goes to an idle warm instance first. */
  const claimWarm = async (role: Role): Promise<boolean> => {
    if (role.freshContext) return false;
    for (const instance of instancesOf(role.id)) {
      if (!isFree(instance) || !hasContext(instance) || !isEconomical(instance))
        continue;
      const ctx = instance.context;
      if (!ctx?.series || (!ctx.contextGroup && !ctx.lastOriginId)) continue;
      const others = instancesOf(role.id).filter(
        (i) => i.id !== instance.id && !i.gone && !i.work,
      );
      if (
        await claimFor(role, instance.id, {
          notThreads: others.flatMap(threadsOf),
          affinity: {
            series: ctx.series,
            ...(ctx.contextGroup ? { contextGroup: ctx.contextGroup } : {}),
            ...(ctx.lastOriginId ? { afterOriginId: ctx.lastOriginId } : {}),
          },
        })
      ) {
        return true;
      }
    }
    return false;
  };

  const claimNext = async (role: Role): Promise<boolean> => {
    const id = nextInstance(role);
    if (!id) return false;
    const others = instancesOf(role.id).filter(
      (i) => i.id !== id && !i.gone && !i.work,
    );
    return claimFor(role, id, { notThreads: others.flatMap(threadsOf) });
  };

  /** The instance was shut down, or the user typed something in it, during the claim. */
  const giveBack = async (claimed: Claimed) => {
    const all = [claimed, ...claimed.together];
    await app.call("release", {
      claimId: claimed.claimId,
      signalIds: all.map((w) => w.signal.id),
    });
  };

  /** The settings, a key, or the offered models changed. */
  const onAccessChange = () => {
    publish();
    for (const instance of instances.values()) {
      checkLimit(instance);
      instance.process.tell(
        "models",
        access?.modelsFor(instance.roleId) ?? null,
      );
      if (instance.waitsForAccess && !roleProblems()[instance.roleId]) {
        delete instance.waitsForAccess;
        instance.status = "working";
        instance.process.tell("resume", null);
      }
    }
    schedule();
  };

  const loadedSettings = (roleId: string) => {
    const s = setup?.settings[roleId]?.settings;
    return JSON.stringify([
      s?.model,
      s?.thinking,
      s?.additionalInstructions,
      s?.maxContextTokens,
      s?.skillsOff,
      s?.mcpTools,
      s?.outputLines,
      s?.outputKb,
      s?.outputShownLines,
    ]);
  };

  const extensionsOf = (roleId: string) =>
    JSON.stringify(
      setup?.settings[roleId]?.settings.extensionsOn.toSorted() ?? [],
    );

  /** What only a new process can change. */
  const startSettings = (roleId: string) =>
    JSON.stringify([
      setup?.settings[roleId]?.settings.shell,
      extensionsOf(roleId),
    ]);

  const isTrusted = () => trustState() === "trusted";

  /** Loads skills, MCP servers, and instructions again. A working instance does it afterwards. */
  const reload = (instance: Instance) => {
    const settings = setup?.settings[instance.roleId]?.settings;
    if (!settings) return;
    if (instance.next === "restart") return;
    if (instance.status !== "idle" || instance.work) {
      instance.next = "reload";
      return;
    }
    delete instance.next;
    instance.loaded = loadedSettings(instance.roleId);
    instance.process.tell("reload", { settings, trusted: isTrusted() });
  };

  /** An admin answered in the browser, and the server saved it. */
  const onTrustChange = () => {
    if (!needsTrust) return;
    log(
      isTrusted()
        ? "You trust this project. Agents get its skills and MCP servers."
        : "Agents work without the skills and MCP servers of this project.",
    );
    openServers();
    for (const instance of instances.values()) reload(instance);
    publish();
  };

  // --- Skills and MCP servers ---

  let saving: Promise<unknown> = Promise.resolve();
  const saveFound = (found: {
    readonly skills?: readonly string[];
    readonly extensions?: readonly string[];
    readonly servers?: Readonly<Record<string, readonly string[] | null>>;
  }) => {
    // One after the other: saves at the same time can apply in any order.
    saving = saving.then(() => callUntilAnswered("found", found)).catch(report);
  };

  /** Tells the settings which extensions of Pi there are. */
  const findExtensions = () => {
    const names = options.extensions?.();
    if (!names || JSON.stringify(names) === saidExtensions) return;
    saidExtensions = JSON.stringify(names);
    saveFound({ extensions: names });
  };

  /** Reads which servers there are, and checks them. */
  const openServers = () => {
    servers?.open(isTrusted()).catch(report);
  };

  const onServersChange = () => {
    publish();
    const found = servers?.state() ?? [];
    if (found.some((s) => s.status === "connecting")) return;
    saveFound({
      servers: Object.fromEntries(
        found.map((s) => [s.name, s.status === "connected" ? s.tools : null]),
      ),
    });
  };

  const usersOf = (server: string) =>
    [...instances.values()].filter(
      (i) => setup?.settings[i.roleId]?.settings.mcpTools[server]?.length !== 0,
    );

  /** Idle instances connect again right away, and the others before their next request. */
  const onLogin = (name: string) => {
    for (const instance of usersOf(name)) {
      instance.process.tell("login", { name });
      if (instance.status === "idle" && !instance.work) reload(instance);
    }
  };

  const mcpToken = async (
    instance: Instance,
    { name, url, refused }: McpTokenCall,
  ) => {
    if (!usersOf(name).includes(instance)) {
      throw new Error(`${name} is off for this agent`);
    }
    if (refused) await servers?.refuse(name, url, refused);
    return servers?.token(name, url) ?? null;
  };

  // --- What the server and the user want ---

  const act = async (action: AgentAction) => {
    const target = (id: string) => instances.get(id);
    const targetsOf = ({ instanceId, roleId }: AgentTarget) =>
      [...instances.values()].filter(
        (i) =>
          (instanceId === undefined || i.id === instanceId) &&
          (roleId === undefined || i.roleId === roleId),
      );
    switch (action.type) {
      case "interrupt": {
        const instance = target(action.instanceId);
        if (instance) {
          await stopWork(instance, {
            reason: STOPPED_BY_USER,
            result: "skipped",
          });
        }
        return;
      }
      case "start":
        startOne(action.roleId);
        return;
      case "reload":
        // What is new on this machine shows up everywhere.
        openServers();
        findExtensions();
        for (const instance of targetsOf(action.target)) reload(instance);
        publish();
        return;
      case "restart":
        for (const { roleId } of targetsOf(action.target)) {
          failedStarts.delete(roleId);
        }
        await Promise.all(
          targetsOf(action.target).map((i) => restart(i, action.now)),
        );
        return;
      case "mcp": {
        const { name } = action;
        if (action.do === "sign-in") await servers?.signIn(name);
        else if (action.do === "sign-out") await servers?.signOut(name);
        else {
          for (const instance of usersOf(name)) reload(instance);
          await servers?.check(name);
        }
        return;
      }
      case "raise-limit": {
        const instance = target(action.instanceId);
        if (instance) raise(instance, action.limit);
        return;
      }
      case "shut-down": {
        const instance = target(action.instanceId);
        if (instance) await remove(instance);
        return;
      }
      case "save-model-access": {
        const { roleId, address, source, key } = action;
        if (roleId && !setup?.roles.some((a) => a.id === roleId)) return;
        await access?.save({
          address,
          source,
          ...(roleId ? { roleId } : {}),
          ...(key ? { key } : {}),
        });
        return;
      }
      case "check-model-access":
        await access?.check(action.roleId);
        return;
      case "use-shared-access":
        await access?.dropOwn(action.roleId);
        return;
    }
  };

  return {
    state,
    hear: (name, data) => {
      switch (name) {
        case "setup":
          setup = data as ControllerSetup;
          if (setup.trusted !== wasTrusted) {
            wasTrusted = setup.trusted;
            onTrustChange();
          }
          if (!access) {
            access = options.access(setup);
            access.open(setup.roles.map((a) => a.id)).catch(report);
            const { cwd } = setup;
            servers = options.servers?.(setup, {
              onChange: onServersChange,
              onLogin,
            });
            if (!options.needsTrust) openServers();
            options
              .needsTrust?.(setup)
              .then((found) => {
                needsTrust = found;
                openServers();
                // Nothing waits for the answer, so whoever started before it reloads.
                for (const instance of instances.values()) reload(instance);
                publish();
                if (trustState() === "asks") options.askForTrust?.(cwd);
              })
              .catch(report);
          } else {
            access.refresh(setup.roles.map((a) => a.id)).catch(report);
          }
          findExtensions();
          lookForTools(Date.now());
          sayTools();
          for (const instance of instances.values()) {
            const known = setup.settings[instance.roleId] !== undefined;
            if (
              known &&
              instance.startedWith !== startSettings(instance.roleId)
            ) {
              restart(instance).catch(report);
            } else if (instance.loaded !== loadedSettings(instance.roleId)) {
              reload(instance);
            }
          }
          onAccessChange();
          return;
        case "access":
          onAccessChange();
          return;
        case "extensions":
          access?.refresh(setup?.roles.map((a) => a.id) ?? []).catch(report);
          return;
        case "changed":
          for (const instance of instances.values()) {
            hold(instance, false).catch(report);
            checkAnswer(instance).catch(report);
          }
          schedule();
          return;
        case "act":
          act(data as AgentAction).catch(report);
          return;
        case "console": {
          const { instanceId, ...message } = data as ToInstance["console"] & {
            readonly instanceId: string;
          };
          const instance = instances.get(instanceId);
          if (!instance) return;
          // Somebody is typing, so it must not stop.
          if (message.type === "input") instance.idleSince = Date.now();
          instance.process.tell("console", message);
        }
      }
    },
    onConnection: (connected) => {
      // Another controller key can count by the next connection.
      tokens.clear();
      if (!connected) return;
      saidActive = "";
      publish();
      sendUnsent();
      for (const instance of instances.values()) {
        if (instance.work) publishGroup(instance.work);
        hold(instance, true).catch(report);
        checkAnswer(instance).catch(report);
      }
      schedule();
    },
    stop: async () => {
      stopped = true;
      servers?.stop();
      stopTicking();
      await Promise.all(
        [...instances.values()].map(async (instance) => {
          instance.gone = true;
          setPaused(instance, false);
          await instance.process.quit();
          const { work } = instance;
          if (!work || work.sentBy || !app.connected()) return;
          await app.call("release", {
            claimId: work.claimId,
            signalIds: work.signalIds,
          });
          await app.call(
            "free",
            work.tasks.map((t) => t.id),
          );
        }),
      ).catch(report);
      instances.clear();
      app.tell("bye");
    },
  };
}

const changedSince = (ids: readonly string[]) =>
  ids.length === 0
    ? "The user replies. Nothing that you read in Atelier has changed since then. Project files may have."
    : `The user replies. Since then, somebody changed ${ids.join(", ")}. Read them again before you rely on them. Project files may have changed as well.`;

/** Remembers the revision of everything that a tool returned. */
function noteRevisions(result: unknown, seen: Map<string, string>): void {
  if (typeof result !== "object" || result === null) return;
  const { id, revision } = result as { id?: unknown; revision?: unknown };
  if (typeof id === "string" && typeof revision === "string") {
    seen.set(id, revision);
  }
  for (const value of Object.values(result)) noteRevisions(value, seen);
}

const sentPrompt = (request: string) =>
  `Another agent asks you this while it works on a task:

${request.trim()}

Your last message is the answer, and nothing else that you write reaches the agent. Keep it short, quote the exact words that matter, and say where the full text is, with the path of the file. If only a command printed it, save its output in a file in ${tmpdir()} first. Say so if you did not find something. Do not take the project files, because the agent that sent you takes care of them.`;

/** The whole answer to a message is in the record. */
const MAX_ANSWER = 2_000;

type Claimed = ClaimedWork & { readonly together: readonly ClaimedWork[] };

const reminder = (taskIds: readonly string[]) =>
  `You stopped without a result for ${taskIds.join(", ")}. Finish it with atelier_finish now. If you did not do it, say so and why. If you need something from the user, ask them.`;

/** What the agent gets to read about its tasks. */
function promptFor(
  tasks: readonly TaskDelivery[],
  selfDev: string,
  /** Whether the agent still knows the thread. */
  knowsThread = false,
): string {
  return tasks
    .map((task) => {
      const { title, origin } = describeTask(task);
      const { target, answer, dependsOn, context, thread, metadata } = task;
      const answers = task.answers ?? (answer ? [answer] : []);
      const selected = target?.textSelection?.quote;
      const facts = [
        `From: ${origin}`,
        ...(target ? [`About: ${target.kind} "${target.id}"`] : []),
        ...(selected ? [`Selected text: ${JSON.stringify(selected)}`] : []),
        ...(dependsOn?.length ? [`Builds on: ${dependsOn.join(", ")}`] : []),
        ...(metadata ? [`Details: ${JSON.stringify(metadata)}`] : []),
      ];
      return [
        `## Task ${task.id}: ${title}`,
        facts.join("\n"),
        task.message,
        ...(task.action === SELF_DEV ? [selfDev] : []),
        ...Object.values(task.resultFields ?? {}),
        ...answers.map(
          (a) => `The answer you waited for:\n${JSON.stringify(a)}`,
        ),
        ...(thread?.earlier && !knowsThread
          ? [`### What came before\n\n${thread.earlier}`]
          : []),
        ...(context ? [`### What came before\n\n${context}`] : []),
      ].join("\n\n");
    })
    .join("\n\n");
}

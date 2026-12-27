/**
 * Simulated agents, to try out the screens and the console before the controller exists. It routes
 * tasks to instances and scales them. Each instance is a process with the real interface of Pi.
 * Nothing here reads or changes the workspace. Replace it with the controller.
 */
import type { InstanceProcess, StartInstance } from "./instance-process.ts";
import type { FromInstance } from "./instance-protocol.ts";
import type {
  AgentAction,
  AgentInstance,
  AgentSettings,
  AgentsState,
  AgentTarget,
  Entry,
  McpServer,
  ModelAccess,
  PersonalSettings,
} from "./model.ts";
import { accessOf, settingsOf } from "./model.ts";
import {
  AGENTS,
  costOf,
  freshMcpServers,
  freshModelAccess,
  freshSettings,
  KEY_EXTENSIONS,
  MCP_TOOLS,
  MODELS,
  newGroup,
  type SimGroup,
  SKILLS,
  seedGroups,
  toolNames,
} from "./simulated-tasks.ts";

const TICK_MS = 500;
/** An idle minute passes in one second, so that you can see instances stop. */
const IDLE_MINUTE_MS = 1000;
/** After this many failed starts in a row, an agent stops trying. */
const MAX_FAILED_STARTS = 3;

const OVER = new Set(["done", "failed", "closed"]);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface Viewer {
  readonly draw: (data: string) => void;
  /** The process is gone. A new one can have the same name. */
  readonly end: () => void;
}

type SimInstance = Mutable<Omit<AgentInstance, "log">> & {
  log: Entry[];
  readonly model: string;
  process: InstanceProcess;
  readonly viewers: Set<Viewer>;
  size: { readonly cols: number; readonly rows: number };
  idleSince: number;
  /** Where the current tasks start in the log. */
  groupStart: number;
};

export interface ConsoleConnection {
  readonly input: (data: string) => void;
  readonly resize: (cols: number, rows: number) => void;
  readonly close: () => void;
}

export interface AgentSimulation {
  readonly state: () => AgentsState;
  readonly act: (action: AgentAction) => void;
  /** Uses settings that something else saved, such as the CLI. */
  readonly setSettings: (
    settings: Readonly<Record<string, AgentSettings>>,
  ) => void;
  /** Connects a terminal to an instance. Undefined if it is not running. */
  readonly open: (
    instanceId: string,
    viewer: Viewer,
  ) => ConsoleConnection | undefined;
  readonly start: () => void;
  /** Ends all instances and forgets everything. */
  readonly stop: () => void;
}

export function createAgentSimulation(options: {
  readonly cwd: string;
  readonly startInstance: StartInstance;
  readonly onChange: () => void;
  readonly settings?: Readonly<Record<string, AgentSettings>>;
}): AgentSimulation {
  const { onChange } = options;
  let connected = true;
  let settings: Readonly<Record<string, AgentSettings>> =
    options.settings ?? freshSettings();
  let instances: SimInstance[] = [];
  let groups: SimGroup[] = seedGroups(Date.now());
  let failedStarts = new Map<string, number>();
  let mcpServers: McpServer[] = freshMcpServers();
  let sharedAccess: ModelAccess = freshModelAccess();
  let personal: Readonly<Record<string, PersonalSettings>> = {};
  let ownAccess: Readonly<Record<string, ModelAccess>> = {};
  let count = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  const instance = (id: string) => instances.find((i) => i.id === id);
  const group = (id: string | undefined) => groups.find((g) => g.id === id);
  const ofAgent = (id: string) => instances.filter((i) => i.agentId === id);
  const canStart = (agentId: string) =>
    (failedStarts.get(agentId) ?? 0) < MAX_FAILED_STARTS;

  const addInstance = (agentId: string, id?: string) => {
    const agent = AGENTS.find((a) => a.id === agentId);
    const own = settingsOf({ settings, personal }, agentId);
    if (!agent || !own || !canStart(agentId)) return;
    const used = new Set(ofAgent(agentId).map((i) => i.id));
    let n = 1;
    while (used.has(`${agentId}-${n}`)) n++;
    const added: SimInstance = {
      id: id ?? `${agentId}-${n}`,
      agentId,
      status: "starting",
      model: own.model,
      log: [],
      contextTokens: 0,
      groupStart: 0,
      idleSince: Date.now(),
      viewers: new Set(),
      size: { cols: 100, rows: 30 },
      process: options.startInstance(
        {
          agent,
          settings: own,
          models: MODELS.map((m) => m.id),
          tools: toolNames(groups.flatMap((g) => g.steps)),
          cwd: options.cwd,
        },
        {
          onMessage: (message) => {
            // An instance that was removed can still have messages on their way.
            if (instances.includes(added)) onMessage(added, message);
          },
          onExit: (problem) => {
            if (instances.includes(added)) onCrash(added, problem);
          },
        },
      ),
    };
    instances.push(added);
    // A restarted instance keeps its place.
    instances.sort((a, b) => a.id.localeCompare(b.id));
  };

  const onCrash = (i: SimInstance, problem: string) => {
    console.error(`[atelier] ${i.id} ended unexpectedly: ${problem}`);
    if (i.status === "starting") {
      failedStarts.set(i.agentId, (failedStarts.get(i.agentId) ?? 0) + 1);
    }
    endGroup(i, {
      kind: "result",
      status: "failed",
      text: "The instance ended unexpectedly.",
    });
    instances = instances.filter((x) => x !== i);
    for (const v of i.viewers) v.end();
    onChange();
  };

  const onMessage = (i: SimInstance, message: FromInstance) => {
    const g = group(i.groupId);
    switch (message.type) {
      case "draw":
        for (const v of i.viewers) v.draw(message.data);
        return;
      case "ready":
        i.status = "idle";
        i.idleSince = Date.now();
        failedStarts.delete(i.agentId);
        if (i.viewers.size > 0) i.process.send({ type: "show", ...i.size });
        break;
      case "entry":
        i.log.push(message.entry);
        if (message.entry.kind === "question") {
          i.status = "waiting";
          if (g) g.status = "waiting";
        }
        break;
      case "answer":
        i.log = i.log.map((e) =>
          e.kind === "question" && e.answer === undefined
            ? { ...e, answer: message.text }
            : e,
        );
        i.status = "working";
        if (g) g.status = "running";
        break;
      case "usage":
        i.contextTokens = message.context;
        if (g) {
          g.tokens = {
            input: g.tokens.input + message.input,
            cached: g.tokens.cached + message.cached,
            output: g.tokens.output + message.output,
          };
          g.cost = costOf(i.model, g.tokens);
        }
        break;
      case "check-off": {
        const task = g?.tasks[message.index];
        if (task) task.status = message.status;
        break;
      }
      case "send-scout": {
        const id = `w-scout-${++count}`;
        i.log.push({ kind: "scout", question: message.question, groupId: id });
        groups.push(
          newGroup({
            id,
            agentId: "scout",
            title: message.question,
            source: `sent by ${i.id}`,
            sentBy: i.id,
            ...(g ? { parentId: g.id } : {}),
            steps: message.steps,
          }),
        );
        break;
      }
      case "chat": {
        // A task was on its way, but the person was faster.
        if (g) {
          g.status = "ready";
          delete g.instanceId;
          delete g.startedAt;
          i.log = i.log.slice(0, i.groupStart);
        }
        const text = message.text.replaceAll(/\s+/g, " ");
        const chat = newGroup({
          id: `w-chat-${++count}`,
          agentId: i.agentId,
          title: `Chat: ${text.length > 50 ? `${text.slice(0, 50)}…` : text}`,
          source: "you",
          status: "running",
          instanceId: i.id,
          startedAt: Date.now(),
          cost: costOf(i.model, { input: 0, cached: 0, output: 0 }),
        });
        groups.push(chat);
        i.groupStart = i.log.length;
        i.groupId = chat.id;
        i.status = "working";
        break;
      }
      case "cleared":
        // For a task, the log was emptied when it was handed out.
        if (!g) i.log = [];
        i.contextTokens = 0;
        break;
      case "end":
        i.log.push(message.result);
        endGroup(i, message.result);
        break;
      case "shut-down":
        shutDown(i);
        break;
    }
    onChange();
  };

  const endGroup = (
    i: SimInstance,
    result: Extract<Entry, { readonly kind: "result" }>,
  ) => {
    const g = group(i.groupId);
    i.status = "idle";
    i.idleSince = Date.now();
    delete i.groupId;
    if (!g) return;
    if (result.status !== "done") closeScouts(i);
    g.status = result.status;
    g.endedAt = Date.now();
    for (const t of g.tasks) {
      if (t.status === "open" && result.status !== "closed") {
        t.status = result.status;
      }
    }
    // Whatever was still open is over as well.
    i.log = i.log.map((e) =>
      e.kind === "question" && e.answer === undefined
        ? { ...e, answer: "Not answered" }
        : e.kind === "scout" && e.answer === undefined
          ? { ...e, answer: "The scout was stopped before it could answer." }
          : e,
    );
    g.log = i.log.slice(i.groupStart);
    if (g.sentBy) {
      const answer =
        result.status === "done"
          ? result.text
          : "The scout was stopped before it could answer.";
      const sender = instance(g.sentBy);
      if (!sender) return;
      sender.log = sender.log.map((e) =>
        e.kind === "scout" && e.groupId === g.id ? { ...e, answer } : e,
      );
      sender.process.send({ type: "scout-answer", text: answer });
    }
  };

  const closeScouts = (sender: SimInstance) => {
    for (const g of groups) {
      if (g.sentBy !== sender.id || OVER.has(g.status)) continue;
      const scout = instances.find((i) => i.groupId === g.id);
      if (scout) {
        scout.process.send({ type: "stop" });
      } else {
        g.status = "closed";
        g.endedAt = Date.now();
      }
    }
  };

  const targets = ({ instanceId, agentId }: AgentTarget) =>
    instances.filter(
      (i) =>
        (instanceId === undefined || i.id === instanceId) &&
        (agentId === undefined || i.agentId === agentId),
    );

  /** Replaces the process, but keeps the name, so an open console stays open. */
  const restart = (i: SimInstance) => {
    shutDown(i, "You restarted the instance.");
    addInstance(i.agentId, i.id);
  };

  /** Does what waited until the tasks were done. */
  const doNext = (i: SimInstance) => {
    const { next } = i;
    if (!next || i.status !== "idle") return;
    delete i.next;
    if (next === "restart") restart(i);
    else i.process.send({ type: "reload" });
  };

  const setAccess = (agentId: string | undefined, access: ModelAccess) => {
    if (agentId === undefined) sharedAccess = access;
    else if (settings[agentId]) ownAccess = { ...ownAccess, [agentId]: access };
  };

  /** Skills and tools are loaded when an instance starts, so it has to reload to get others. */
  const changeSettings = (next: Readonly<Record<string, AgentSettings>>) => {
    const loaded = (s: AgentSettings | undefined) => [
      s?.mcpTools,
      s?.skillsOff,
    ];
    for (const i of instances) {
      if (
        !Bun.deepEquals(loaded(settings[i.agentId]), loaded(next[i.agentId]))
      ) {
        i.next ??= "reload";
      }
    }
    settings = next;
    for (const i of instances) doNext(i);
  };

  const setMcpServer = (name: string, change: Partial<McpServer>) => {
    mcpServers = mcpServers.map((s) => {
      if (s.name !== name) return s;
      const { problem: _solved, ...rest } = s;
      return { ...rest, ...change };
    });
  };

  const shutDown = (i: SimInstance, text = "You shut the instance down.") => {
    endGroup(i, { kind: "result", status: "closed", text });
    instances = instances.filter((x) => x !== i);
    i.process.stop();
    for (const v of i.viewers) v.end();
  };

  const assign = (i: SimInstance, g: SimGroup) => {
    i.log = [
      { kind: "task", title: g.title, source: g.source, text: g.text },
      ...(g.handover ? [g.handover] : []),
    ];
    i.groupStart = 0;
    i.status = "working";
    i.groupId = g.id;
    delete g.reason;
    g.status = "running";
    g.instanceId = i.id;
    g.startedAt = Date.now();
    i.process.send({
      type: "task",
      prompt: [
        `**Task: ${g.title}** (${g.source})`,
        ...(g.text === g.title ? [] : [g.text]),
        ...(g.handover
          ? [
              `From ${g.handover.from}: ${g.handover.text}`,
              `Changed: ${g.handover.changed.join(", ")}`,
            ]
          : []),
      ].join("\n\n"),
      steps: g.steps,
    });
  };

  /** Starts and stops instances, like Kubernetes does for a deployment. */
  const scale = () => {
    for (const i of instances) doNext(i);
    for (const { id } of AGENTS) {
      const s = settings[id];
      if (!s) continue;
      const min = s.active ? s.min : 0;
      const max = s.active ? s.max : 0;
      for (let n = ofAgent(id).length; n < min; n++) addInstance(id);
      for (const i of ofAgent(id).reverse()) {
        // Do not take away a console that someone is looking at.
        if (i.viewers.size > 0) i.idleSince = Date.now();
        if (i.status !== "idle") continue;
        const n = ofAgent(id).length;
        const expired =
          Date.now() - i.idleSince > s.idleMinutes * IDLE_MINUTE_MS;
        if (n > max || (n > min && expired)) {
          shutDown(i);
        } else if (expired && i.contextTokens > 0) {
          i.contextTokens = 0;
          i.process.send({ type: "clear" });
        }
      }
    }
  };

  const handOut = () => {
    const wanted = new Map<string, number>();
    for (const g of groups) {
      if (g.status !== "ready") continue;
      const s = settings[g.agentId];
      const name = AGENTS.find((a) => a.id === g.agentId)?.name ?? g.agentId;
      const before = group(g.after);
      const runs = (other: SimGroup) =>
        other.instanceId !== undefined && !OVER.has(other.status);
      if (!s?.active) {
        g.reason = `${name} is turned off`;
      } else if (
        accessOf({ sharedAccess, ownAccess }, g.agentId).status !== "works"
      ) {
        g.reason = "Waits for access to the models";
      } else if (before && before.status !== "done") {
        g.reason = `Waits for “${before.title}”`;
      } else if (
        g.changesFiles &&
        groups.some((x) => x.changesFiles && runs(x))
      ) {
        g.reason = "Another task is changing project files";
      } else if (g.page && groups.some((x) => x.page === g.page && runs(x))) {
        g.reason = "Another task is changing this page";
      } else {
        const idle = ofAgent(g.agentId).filter(
          (i) => i.status === "idle" && !i.next,
        );
        // Clear a context that a follow-up may still need only if there is no other way.
        const free =
          idle.find((i) => i.contextTokens === 0) ??
          (ofAgent(g.agentId).length < s.max ? undefined : idle[0]);
        if (free) {
          assign(free, g);
          continue;
        }
        if (!canStart(g.agentId)) {
          g.reason = `${name} could not start. The terminal of the server shows why.`;
          continue;
        }
        const starting = ofAgent(g.agentId).filter(
          (i) => i.status === "starting",
        ).length;
        const needed = (wanted.get(g.agentId) ?? 0) + 1;
        wanted.set(g.agentId, needed);
        const room = ofAgent(g.agentId).length < s.max;
        if (needed > starting && room) addInstance(g.agentId);
        g.reason =
          needed <= starting || room
            ? "An instance is starting"
            : `All ${s.max === 1 ? "" : `${s.max} `}${name} instances are busy`;
      }
    }
  };

  const tick = () => {
    if (!connected) return;
    scale();
    handOut();
    onChange();
  };

  const endAll = () => {
    const ended = instances;
    instances = [];
    for (const i of ended) {
      i.process.stop();
      for (const v of i.viewers) v.end();
    }
  };

  const reset = () => {
    endAll();
    connected = true;
    groups = seedGroups(Date.now());
    failedStarts = new Map();
    mcpServers = freshMcpServers();
    sharedAccess = freshModelAccess();
    ownAccess = {};
  };

  return {
    state: () => ({
      connected,
      agents: AGENTS,
      settings,
      models: MODELS,
      skills: SKILLS,
      mcpServers,
      sharedAccess,
      ownAccess,
      personal,
      keyExtensions: KEY_EXTENSIONS,
      instances: instances.map((i) => ({
        id: i.id,
        agentId: i.agentId,
        status: i.status,
        log: i.log,
        contextTokens: i.contextTokens,
        ...(i.next ? { next: i.next } : {}),
        ...(i.groupId ? { groupId: i.groupId } : {}),
      })),
      groups: groups.map(({ steps: _steps, handover: _handover, ...g }) => g),
    }),
    act: (action) => {
      switch (action.type) {
        case "interrupt":
          instance(action.instanceId)?.process.send({ type: "stop" });
          return;
        case "start": {
          const max = settings[action.agentId]?.max ?? 0;
          failedStarts.delete(action.agentId);
          if (connected && ofAgent(action.agentId).length < max) {
            addInstance(action.agentId);
          }
          break;
        }
        case "shut-down": {
          const i = instance(action.instanceId);
          if (i) shutDown(i);
          break;
        }
        case "reload":
        case "restart":
          for (const i of targets(action.target)) {
            if (action.type === "restart" && action.now) restart(i);
            // A restart also reloads everything.
            else if (i.next !== "restart") i.next = action.type;
          }
          for (const i of instances) doNext(i);
          break;
        case "mcp": {
          const { name } = action;
          if (action.do === "sign-out") {
            setMcpServer(name, { status: "signed-out" });
            break;
          }
          // The simulation connects to nothing.
          setMcpServer(name, { status: "connecting" });
          setTimeout(() => {
            if (
              mcpServers.find((s) => s.name === name)?.status !== "connecting"
            ) {
              return;
            }
            setMcpServer(name, {
              status: "connected",
              tools: MCP_TOOLS[name] ?? [],
            });
            for (const i of instances) {
              const tools = settings[i.agentId]?.mcpTools[name];
              if (tools?.length !== 0) i.next ??= "reload";
            }
            onChange();
          }, 1200);
          break;
        }
        case "save-model-access": {
          const { address, source, newKey, agentId } = action;
          // An agent that gets its own access does not take over the shared key.
          const before = agentId ? ownAccess[agentId] : sharedAccess;
          const hasKey = newKey || before?.hasKey === true;
          setAccess(agentId, {
            address,
            source,
            hasKey,
            status:
              source !== "key" || newKey || before?.status === "works"
                ? "works"
                : hasKey
                  ? "rejected"
                  : "missing",
            checkedAt: Date.now(),
          });
          break;
        }
        case "use-shared-access": {
          const { [action.agentId]: _own, ...rest } = ownAccess;
          ownAccess = rest;
          break;
        }
        case "check-model-access":
        case "reject-key": {
          const { agentId } = action;
          const before = agentId ? ownAccess[agentId] : sharedAccess;
          if (!before) return;
          setAccess(agentId, {
            ...before,
            ...(action.type === "reject-key" ? { status: "rejected" } : {}),
            checkedAt: Date.now(),
          });
          break;
        }
        case "save-settings": {
          if (!settings[action.agentId]) return;
          changeSettings({ ...settings, [action.agentId]: action.settings });
          personal = { ...personal, [action.agentId]: action.personal };
          break;
        }
        case "reset":
          reset();
          settings = freshSettings();
          personal = {};
          break;
        case "set-connected":
          connected = action.connected;
          if (connected) break;
          // The instances belong to the controller, so their tasks go back in line.
          endAll();
          for (const g of groups) {
            if (OVER.has(g.status) || !g.instanceId) continue;
            g.status = g.source === "you" ? "closed" : "ready";
            if (g.source === "you") g.endedAt = Date.now();
            delete g.instanceId;
            for (const t of g.tasks) t.status = "open";
          }
          // The one who sent these scouts starts again, and sends new ones.
          groups = groups.filter((g) => !g.sentBy || OVER.has(g.status));
      }
      onChange();
    },
    open: (instanceId, viewer) => {
      const i = instance(instanceId);
      if (!i) return undefined;
      let opened = false;
      return {
        input: (data) => i.process.send({ type: "input", data }),
        resize: (cols, rows) => {
          i.size = { cols, rows };
          i.viewers.add(viewer);
          i.process.send({ type: opened ? "resize" : "show", cols, rows });
          opened = true;
        },
        close: () => {
          i.viewers.delete(viewer);
          if (i.viewers.size === 0) i.process.send({ type: "hide" });
        },
      };
    },
    start: () => {
      if (timer) return;
      timer = setInterval(tick, TICK_MS);
      tick();
    },
    setSettings: (next) => {
      changeSettings(next);
      onChange();
    },
    stop: () => {
      clearInterval(timer);
      timer = undefined;
      reset();
    },
  };
}

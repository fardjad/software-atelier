/**
 * What the agent screens show, and what a person can do there. An agent says what to run and how
 * many, like a deployment. An instance is a running copy that gets one group of tasks after
 * another, and has a console, like a pod. A task is like a request: it is routed to an instance
 * when one is free and the rules allow it. The glossary of the workspace defines these words.
 */
import { z } from "zod";
import type {
  Lists,
  PermissionCatalog,
  PersonalSettings,
  Role,
  RoleSettings,
} from "../../model/index.ts";

export type { PersonalSettings, Role, RoleSettings };

export type InstanceStatus = "starting" | "idle" | "working" | "waiting";

export type TaskStatus =
  "ready" | "running" | "waiting" | "done" | "failed" | "closed";

export type Entry =
  | {
      readonly kind: "task";
      readonly title: string;
      readonly origin: string;
      readonly text: string;
    }
  | { readonly kind: "note"; readonly text: string }
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "tool";
      readonly name: string;
      readonly input: string;
      readonly output: string;
    }
  | {
      readonly kind: "helper";
      /** The name of its role. */
      readonly name: string;
      readonly request: string;
      readonly groupId: string;
      readonly answer?: string;
    }
  | { readonly kind: "user"; readonly text: string }
  | {
      readonly kind: "request";
      readonly text: string;
      readonly options: readonly string[];
      readonly answer?: string;
    }
  | {
      readonly kind: "result";
      readonly status: "done" | "failed" | "closed";
      readonly text: string;
      readonly changed?: readonly string[];
    };

export interface AgentInstance {
  /** For example "editor-1". */
  readonly id: string;
  readonly roleId: string;
  readonly status: InstanceStatus;
  readonly groupId?: string;
  /** What it does right now, in a few words. */
  readonly action?: string;
  /** Its connection is gone for so long that it could lose its tasks. */
  readonly paused?: boolean;
  /** How much of its context is in use. */
  readonly contextTokens: number;
  /** Set while it stands still because its tasks cost as much as they may, in dollars. */
  readonly atLimit?: number;
  /** What happens to it when its tasks are done. */
  readonly next?: "reload" | "restart";
}

/** Tasks that one instance gets together. Most groups have one task. */
export interface TaskGroup {
  readonly id: string;
  readonly roleId: string;
  readonly title: string;
  /** The kind of its origin. */
  readonly origin: string;
  readonly status: TaskStatus;
  /** Why it is not running yet, or why it ended. */
  readonly reason?: string;
  readonly instanceId?: string;
  /** The group whose instance sent this one with a request. */
  readonly parentId?: string;
  readonly tasks: readonly GroupTask[];
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly tokens: {
    readonly input: number;
    readonly cached: number;
    readonly output: number;
  };
  /** In dollars. Null means that the price of the model is unknown. */
  readonly cost: number | null;
}

export interface GroupTask {
  /** The id of the task in the workspace. Missing if it was not saved there. */
  readonly id?: string;
  readonly label: string;
  readonly status: "open" | "waiting" | "done" | "failed" | "closed";
}

export const isGroupOver = (group: Pick<TaskGroup, "status">): boolean =>
  group.status === "done" ||
  group.status === "failed" ||
  group.status === "closed";

/** An MCP server that was found on this machine. The login is the same for all agents. */
export interface McpServer {
  readonly name: string;
  readonly address: string;
  /** "unknown" without a controller, because only that checks them. */
  readonly status:
    | "connected"
    | "connecting"
    | "signed-out"
    | "failed"
    | "unknown";
  /** Whether you sign in to it in the browser. */
  readonly login: boolean;
  /** The names of its tools. Empty until it was connected once. */
  readonly tools: readonly string[];
  readonly problem?: string;
  /** Set while you sign in. The page to open for it. */
  readonly signInPage?: string;
}

/** How agents reach the models. The browser never gets the key. */
export interface ModelAccess {
  readonly address: string;
  /** "key" is one that you entered. Anything else is the name of an extension. */
  readonly source: string;
  readonly hasKey: boolean;
  readonly status: "works" | "rejected" | "missing" | "unknown";
  /** What is wrong, if the status does not say it. */
  readonly problem?: string;
  readonly checkedAt: number;
}

export const accessOf = (
  state: Pick<AgentsState, "sharedAccess" | "ownAccess">,
  roleId: string,
): ModelAccess => state.ownAccess[roleId] ?? state.sharedAccess;

/** The shared settings of a role with your own choices on top. */
export const settingsOf = (
  state: Pick<AgentsState, "settings" | "personal">,
  roleId: string,
): RoleSettings | undefined => {
  const shared = state.settings[roleId];
  return shared && { ...shared, ...state.personal[roleId] };
};

/** `flagged` means that only prompts are kept that look unsafe. */
export type Retention = "none" | "flagged" | "kept";

/** What helps to choose a model. */
export interface ModelInfo {
  readonly id: string;
  readonly price: string;
  /** The price and the score in a few characters. */
  readonly brief?: string;
  /** The price for large requests, if it is different. */
  readonly largePrice?: string;
  readonly scores?: {
    readonly intelligence?: number;
    readonly coding?: number;
  };
  readonly retention?: Retention;
}

/** The part of the state that only the controller knows. */
export interface ControllerState {
  readonly instances: readonly AgentInstance[];
  readonly models: readonly ModelInfo[];
  readonly mcpServers: readonly McpServer[];
  /** Skills and MCP servers that could not be read, and why. */
  readonly loadProblems: readonly string[];
  readonly sharedAccess: ModelAccess;
  /** By agent. A key can have its own limits and allowed models. */
  readonly ownAccess: Readonly<Record<string, ModelAccess>>;
  /** The names of the extensions that can supply a key. */
  readonly keyExtensions: readonly string[];
  /** Null if the project brings no skills or MCP servers of its own. */
  readonly trust: "asks" | "trusted" | "untrusted" | null;
  /** By agent. Why it cannot start, such as a missing model. */
  readonly problems: Readonly<Record<string, string>>;
}

export const NO_ACCESS: ModelAccess = {
  address: "https://openrouter.ai/api/v1",
  source: "key",
  hasKey: false,
  status: "missing",
  checkedAt: 0,
};

/** Without a controller. */
export const EMPTY_CONTROLLER_STATE: ControllerState = {
  instances: [],
  models: [],
  mcpServers: [],
  loadProblems: [],
  sharedAccess: NO_ACCESS,
  ownAccess: {},
  keyExtensions: [],
  trust: null,
  problems: {},
};

export interface Totals {
  readonly cost: number;
  /** Requests whose cost is unknown. They are not in `cost`. */
  readonly unknown: number;
  readonly requests: number;
  readonly input: number;
  readonly cached: number;
  readonly output: number;
}

/** What the agents of an initiative used on this machine. */
export interface AgentsUsage {
  readonly total: Totals;
  /** By role. */
  readonly roles: Readonly<Record<string, Totals>>;
  /** The day that `today` and `allowedToday` are about. */
  readonly day: string;
  readonly today: number;
  /** What the user allowed today, in addition to the limit. */
  readonly allowedToday: number;
}

export const NO_USAGE: AgentsUsage = {
  total: { cost: 0, unknown: 0, requests: 0, input: 0, cached: 0, output: 0 },
  roles: {},
  day: "",
  today: 0,
  allowedToday: 0,
};

/** Whether no new task may start today. */
export const isOverDay = ({
  usage: { today, allowedToday },
  dayLimit,
}: Pick<AgentsState, "usage" | "dayLimit">): boolean =>
  dayLimit !== null && today >= dayLimit + allowedToday;

/** What a role may do now is on the side of the web app. This is what an admin has to know about it. */
export interface RoleAccess {
  /** What its shared file says, or what its Playbook names. */
  readonly lists: Lists;
  /** Whether an admin changed what its Playbook gives it. */
  readonly isChanged: boolean;
  /** What its shared file adds, and what no admin allowed on this machine yet. */
  readonly waiting: readonly PermissionInfo[];
  /** The CLI keys because of which its shell is blocked. Empty if the shell works or is off. */
  readonly shellBlocks: readonly {
    /** Only admins see whose key it is. */
    readonly key?: { readonly name: string; readonly person: string };
    readonly more: readonly PermissionInfo[];
  }[];
}

export interface PermissionInfo {
  readonly name: string;
  readonly description: string;
}

export interface AgentsState extends ControllerState {
  /** What there is to allow. Null until the web app sent it. */
  readonly permissionCatalog: PermissionCatalog | null;
  /** By role. */
  readonly roleAccess: Readonly<Record<string, RoleAccess>>;
  readonly usage: AgentsUsage;
  /** What the initiative may cost each day, in dollars. */
  readonly dayLimit: number | null;
  readonly connected: boolean;
  /** Whether the controller runs other code than the web app. */
  readonly outdated: boolean;
  readonly roles: readonly Role[];
  readonly settings: Readonly<Record<string, RoleSettings>>;
  /** By role. */
  readonly personal: Readonly<Record<string, PersonalSettings>>;
  readonly skills: readonly string[];
  /** The extensions of the setup of Pi on the machine of the controller. */
  readonly extensions: readonly string[];
  /** In the order in which it was requested. */
  readonly groups: readonly TaskGroup[];
}

/** One instance, all instances of a role, or everything if both are missing. */
const targetSchema = z.object({
  instanceId: z.string().optional(),
  roleId: z.string().optional(),
});
export type AgentTarget = z.infer<typeof targetSchema>;

/** Without an agent, it is about the access that agents share. */
const forAgent = { roleId: z.string().optional() };

/** What a person can do with the agents, apart from typing in a console. */
export const agentActionSchema = z.discriminatedUnion("type", [
  /** Closes the current tasks. The instance keeps running. */
  z.object({ type: z.literal("interrupt"), instanceId: z.string() }),
  /** Starts one more instance, up to the maximum. */
  z.object({ type: z.literal("start"), roleId: z.string() }),
  /** Lets the current tasks of an instance cost this much, in dollars. */
  z.object({
    type: z.literal("raise-limit"),
    instanceId: z.string(),
    limit: z.number().positive(),
  }),
  /** Allows more than the limit for a day, until the day ends. */
  z.object({ type: z.literal("allow-today"), amount: z.number().positive() }),
  /** Ends an instance. A new one starts if there are fewer than the minimum. */
  z.object({ type: z.literal("shut-down"), instanceId: z.string() }),
  /** Loads skills, MCP servers, and instructions again, and keeps the context. */
  z.object({ type: z.literal("reload"), target: targetSchema }),
  /** Replaces the process, which empties the context. */
  z.object({
    type: z.literal("restart"),
    target: targetSchema,
    /** Closes the current tasks. Otherwise, it waits until they are done. */
    now: z.boolean(),
  }),
  z.object({
    type: z.literal("mcp"),
    name: z.string(),
    do: z.enum(["sign-in", "sign-out", "reconnect"]),
  }),
  z.object({
    type: z.literal("save-model-access"),
    ...forAgent,
    address: z.url({ protocol: /^https?$/ }),
    source: z.string(),
    /** Missing if the saved one stays. It goes to the controller and is never sent back. */
    key: z.string().min(1).exactOptional(),
  }),
  /** Whether agents may load the skills and MCP servers of the project. */
  z.object({ type: z.literal("trust-project"), trusted: z.boolean() }),
  z.object({ type: z.literal("check-model-access"), ...forAgent }),
  /** Removes the access that only this agent has. */
  z.object({ type: z.literal("use-shared-access"), roleId: z.string() }),
]);
export type AgentAction = z.infer<typeof agentActionSchema>;

/** What the browser sends to a console. */
export const consoleMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({
    type: z.literal("size"),
    cols: z.number().int().min(10).max(500),
    rows: z.number().int().min(4).max(300),
  }),
]);
export type ConsoleMessage = z.infer<typeof consoleMessageSchema>;

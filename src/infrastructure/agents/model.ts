/**
 * What the agent screens show. An agent says what to run and how many, like a deployment.
 * An instance is a running copy that gets one group of tasks after another, and has a console, like a pod.
 * The words are defined in the glossary of the workspace, in the area "Agents".
 * A task is like a request: it is routed to an instance when one is free and the rules allow it.
 * The simulation fills this now, and the controller will later. The console itself is a terminal
 * that Pi draws, so it is not part of this.
 */
import { z } from "zod";

export interface AgentInfo {
  readonly id: string;
  readonly name: string;
  readonly work: string;
  readonly capabilities: readonly string[];
  readonly systemInstructions: string;
}

/** Saved with the initiative, so everyone gets them. */
export interface AgentSettings {
  readonly active: boolean;
  /** Added to the system instructions, for this initiative. */
  readonly additionalInstructions: string;
  readonly model: string;
  readonly thinking: "off" | "low" | "medium" | "high";
  readonly shell: boolean;
  /** This many instances run even if there is no task. */
  readonly min: number;
  readonly max: number;
  /** After this time without a task, an instance above the minimum stops. */
  readonly idleMinutes: number;
  /** In dollars for each group of tasks. Null means that there is no limit. */
  readonly costLimit: number | null;
  /**
   * The tools that this agent may use, for each MCP server by name. Without an entry, it may use
   * all of them, also ones that the server adds later. An empty list turns the server off.
   */
  readonly mcpTools: Readonly<Record<string, readonly string[]>>;
  /** The names of the skills that this agent does not get. New skills are on. */
  readonly skillsOff: readonly string[];
}

/** What a person uses instead of the shared settings, on their machine. */
export type PersonalSettings = Partial<
  Pick<AgentSettings, "model" | "thinking">
>;

export type InstanceStatus = "starting" | "idle" | "working" | "waiting";

export type TaskStatus =
  "ready" | "running" | "waiting" | "done" | "failed" | "closed";

export type Entry =
  | {
      readonly kind: "task";
      readonly title: string;
      readonly source: string;
      readonly text: string;
    }
  | { readonly kind: "note"; readonly text: string }
  | {
      readonly kind: "handover";
      readonly from: string;
      readonly text: string;
      readonly changed: readonly string[];
    }
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "tool";
      readonly name: string;
      readonly input: string;
      readonly output: string;
    }
  | {
      readonly kind: "scout";
      readonly question: string;
      readonly groupId: string;
      readonly answer?: string;
    }
  | { readonly kind: "user"; readonly text: string }
  | {
      readonly kind: "question";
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
  readonly agentId: string;
  readonly status: InstanceStatus;
  readonly groupId?: string;
  /** What happened since the context was empty. */
  readonly log: readonly Entry[];
  /** How much of its context is in use. */
  readonly contextTokens: number;
  /** What happens to it when its tasks are done. */
  readonly next?: "reload" | "restart";
}

/** Tasks that one instance gets together. Most groups have one task. */
export interface TaskGroup {
  readonly id: string;
  readonly agentId: string;
  readonly title: string;
  /** Where it comes from, such as "plan step 2". */
  readonly source: string;
  readonly status: TaskStatus;
  /** Why it is not running yet. */
  readonly reason?: string;
  readonly instanceId?: string;
  /** The group whose instance sent this one to the scout. */
  readonly parentId?: string;
  readonly tasks: readonly {
    readonly label: string;
    readonly status: "open" | "done" | "failed";
  }[];
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly tokens: {
    readonly input: number;
    readonly cached: number;
    readonly output: number;
  };
  /** In dollars. Null means that the price of the model is unknown. */
  readonly cost: number | null;
  /** What happened during these tasks, once they are over. */
  readonly log?: readonly Entry[];
}

/** An MCP server that was found on this machine. The login is the same for all agents. */
export interface McpServer {
  readonly name: string;
  readonly address: string;
  readonly status: "connected" | "connecting" | "signed-out" | "failed";
  /** Whether you sign in to it in the browser. */
  readonly login: boolean;
  /** The names of its tools. Empty until it was connected once. */
  readonly tools: readonly string[];
  readonly problem?: string;
}

/** How agents reach the models. The browser never gets the key. */
export interface ModelAccess {
  readonly address: string;
  /** "key" is one that you entered. Anything else is the name of an extension. */
  readonly source: string;
  readonly hasKey: boolean;
  readonly status: "works" | "rejected" | "missing";
  readonly checkedAt: number;
}

export const accessOf = (
  state: Pick<AgentsState, "sharedAccess" | "ownAccess">,
  agentId: string,
): ModelAccess => state.ownAccess[agentId] ?? state.sharedAccess;

/** The shared settings of an agent with your own choices on top. */
export const settingsOf = (
  state: Pick<AgentsState, "settings" | "personal">,
  agentId: string,
): AgentSettings | undefined => {
  const shared = state.settings[agentId];
  return shared && { ...shared, ...state.personal[agentId] };
};

export interface AgentsState {
  readonly connected: boolean;
  readonly agents: readonly AgentInfo[];
  readonly settings: Readonly<Record<string, AgentSettings>>;
  /** By agent. */
  readonly personal: Readonly<Record<string, PersonalSettings>>;
  readonly models: readonly { readonly id: string; readonly price: string }[];
  readonly skills: readonly string[];
  readonly mcpServers: readonly McpServer[];
  /** For every agent that has no access of its own. */
  readonly sharedAccess: ModelAccess;
  /** By agent. A key can have its own limits and allowed models. */
  readonly ownAccess: Readonly<Record<string, ModelAccess>>;
  /** The names of the extensions that can supply a key. */
  readonly keyExtensions: readonly string[];
  readonly instances: readonly AgentInstance[];
  /** In the order in which it was requested. */
  readonly groups: readonly TaskGroup[];
}

/** One instance, all instances of an agent, or everything if both are missing. */
const targetSchema = z.object({
  instanceId: z.string().optional(),
  agentId: z.string().optional(),
});
export type AgentTarget = z.infer<typeof targetSchema>;

const thinkingSchema = z.enum(["off", "low", "medium", "high"]);

export const agentSettingsSchema = z.object({
  active: z.boolean(),
  additionalInstructions: z.string(),
  model: z.string(),
  thinking: thinkingSchema,
  shell: z.boolean(),
  min: z.number().int().min(0),
  max: z.number().int().min(0).max(20),
  idleMinutes: z.number().min(0),
  costLimit: z.number().nullable(),
  skillsOff: z.array(z.string()).readonly(),
  mcpTools: z.record(z.string(), z.array(z.string()).readonly()),
});

/** Without an agent, it is about the access that agents share. */
const forAgent = { agentId: z.string().optional() };

/** What a person can do with the agents, apart from typing in a console. */
export const agentActionSchema = z.discriminatedUnion("type", [
  /** Closes the current tasks. The instance keeps running. */
  z.object({ type: z.literal("interrupt"), instanceId: z.string() }),
  /** Starts one more instance, up to the maximum. */
  z.object({ type: z.literal("start"), agentId: z.string() }),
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
    /** The simulation does not send the key itself. */
    newKey: z.boolean(),
  }),
  z.object({ type: z.literal("check-model-access"), ...forAgent }),
  /** Removes the access that only this agent has. */
  z.object({ type: z.literal("use-shared-access"), agentId: z.string() }),
  z.object({
    type: z.literal("save-settings"),
    agentId: z.string(),
    settings: agentSettingsSchema,
    personal: z.object({
      model: z.string().exactOptional(),
      thinking: thinkingSchema.exactOptional(),
    }),
  }),
  /** Only for the simulation. */
  z.object({ type: z.literal("reset") }),
  z.object({ type: z.literal("set-connected"), connected: z.boolean() }),
  z.object({ type: z.literal("reject-key"), ...forAgent }),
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

/** The agent that Auto would pick for a comment. */
export const AUTO_AGENT_FOR_COMMENTS = "editor";

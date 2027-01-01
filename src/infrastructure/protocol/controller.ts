/** What the web app, the controller, and its instances tell each other. */
import type {
  ActorRef,
  EffectiveSettings,
  JsonSchema,
  Role,
  UserRequest,
} from "../../model/index.ts";
import type { Entry, Retention } from "./agents.ts";

/** A result field, as the tool that finishes tasks takes it. */
export interface ResultFieldInfo {
  readonly name: string;
  readonly schema: JsonSchema;
}

export interface ToolInfo {
  readonly name: string;
  /** What a person sees in the console. */
  readonly label: string;
  readonly description: string;
  readonly input: JsonSchema;
  /** Of what a script gets. Without it, a script gets the text. */
  readonly output?: JsonSchema;
  /** Its text is never cut, because the agent asked for all of it. */
  readonly complete?: boolean;
}

export interface ToolResult {
  /** What the model reads. */
  readonly text: string;
  /** Everything, for a script. */
  readonly data?: unknown;
}

/** An extension of the workspace that can supply keys. */
export interface KeyExtension {
  readonly name: string;
  /** The path of its server module. */
  readonly module: string;
}

/** A model that an access offers. */
export interface OfferedModel {
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly maxTokens: number;
  readonly thinking: boolean;
  readonly images: boolean;
  /** In dollars per million tokens. Null means that the service does not say it. */
  readonly price: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
    /** Other prices for a whole request with more input tokens than this. */
    readonly tiers?: readonly {
      readonly inputTokensAbove: number;
      readonly input: number;
      readonly output: number;
      readonly cacheRead: number;
      readonly cacheWrite: number;
    }[];
  } | null;
  /** From 0 to 100, by Artificial Analysis. */
  readonly scores?: {
    readonly intelligence?: number;
    readonly coding?: number;
  };
  /** Whether prompts are kept. Missing if the service does not say it. */
  readonly retention?: Retention;
}

export interface UsageEntry {
  /** When it ended, as an ISO time. */
  readonly at: string;
  readonly roleId: string;
  /** The role with the key of its controller. The web app adds it. */
  readonly actor?: ActorRef;
  readonly instanceId: string;
  /** Missing for a request without a task, such as making the context shorter. */
  readonly groupId?: string;
  readonly model: string;
  /** All input, with the part that came from the cache. */
  readonly input: number;
  readonly cached: number;
  readonly cacheWrite: number;
  readonly output: number;
  /** In dollars. Null if the price is unknown. */
  readonly cost: number | null;
  /** Set if the service said what it cost. Otherwise, it comes from the list of prices. */
  readonly reported?: true;
  readonly failed?: true;
}

/** What a controller needs to know about its initiative. It gets it again after each change. */
export interface ControllerSetup {
  readonly initiativeId: string;
  /** The folder of the project. */
  readonly cwd: string;
  readonly roles: readonly Role[];
  readonly settings: Readonly<Record<string, EffectiveSettings>>;
  /** Whether an admin trusts the project. Null if nobody answered yet. */
  readonly trusted: boolean | null;
  /** Extensions of the workspace that can supply keys. */
  readonly keyExtensions: readonly KeyExtension[];
  /** The source of Atelier, for tasks that change Atelier itself. */
  readonly sourceDir?: string;
  /** Why no new task may start today. */
  readonly dayProblem?: string;
  /** What the web app does for agents, with one tool for each operation. */
  readonly tools: readonly ToolInfo[];
  /** What a result can say besides done, failed, or skipped. */
  readonly resultFields: readonly ResultFieldInfo[];
}

/** What the process of an instance gets when it starts. */
export interface InstanceSetup {
  readonly instanceId: string;
  readonly cwd: string;
  readonly role: Role;
  readonly settings: EffectiveSettings["settings"];
  /** Whether it may load the skills and MCP servers of the project. */
  readonly trusted: boolean;
  readonly tools: readonly ToolInfo[];
  readonly resultFields: readonly ResultFieldInfo[];
  /** The roles that it can send with a request. */
  readonly helpers: readonly Role[];
  /** Null if the service could not be asked. */
  readonly models: readonly OfferedModel[] | null;
}

/** What the process adds for itself. */
export interface InstanceStart extends InstanceSetup {
  /** An empty folder that Pi uses for its own files. */
  readonly home: string;
  /** The folder where the user keeps skills and MCP servers for Pi. */
  readonly piDir: string;
  /** Folders that the file tools do not open: where Atelier keeps logins, and links to sign in. */
  readonly privateDirs: readonly string[];
  /** The folder of the workspace, which the file tools only change where extensions are. */
  readonly workspaceDir: string;
  readonly retryDelayMs?: number;
}

export interface InstanceTask {
  readonly prompt: string;
  /** Whether the context has to be emptied first. */
  readonly fresh: boolean;
}

/** Something that the user typed in the console. */
export interface InstanceMessage {
  readonly text: string;
  /** Set if the instance believes that it has nothing to do. */
  readonly idle?: true;
}

/** Asks what to say about a shortened output, and with `save` for a folder for its full text. */
export interface KeepCall {
  readonly save: boolean;
}

export interface Kept {
  /** The name of the role that the agent can send with a request about it, if one can run. */
  readonly helper?: string;
  /** A new folder. Missing if there is none. */
  readonly dir?: string;
}

/** Asks for the token of a role, or whether its shell is blocked. */
export interface RoleCall {
  readonly roleId: string;
}

/** With it, the web app knows for which role the controller calls a tool. */
export interface RoleToken {
  readonly token: string;
  readonly expiresAt: string;
}

/** A request for another role. */
export interface SendCall {
  readonly roleId: string;
  readonly request: string;
}

/** Asks for the project files, or gives them back. `checks` is set to only run checks on them. */
export interface PlaceCall {
  readonly release?: true;
  readonly checks?: true;
}

/** `wait` says who has the project files. `note` is what to know before changing something. */
export interface PlaceAnswer {
  readonly wait?: string;
  readonly note?: string;
  readonly kept?: true;
}

/** Asks for the token of an MCP server. `refused` is one that the server did not take. */
export interface McpTokenCall {
  readonly name: string;
  readonly url: string;
  readonly refused?: string;
}

/** What the agent asks, or the id of a request that somebody asked already. */
export interface AskCall {
  readonly taskIds: readonly string[];
  readonly request?: UserRequest;
  /** More requests that the same tasks need. */
  readonly more?: readonly UserRequest[];
  readonly id?: string;
  readonly pages?: readonly string[];
}

/** The reply of the user to an awaited record. `selected` are positions in the options. */
export interface AnswerCall {
  readonly collection: string;
  readonly id: string;
  readonly selected: readonly number[];
  readonly text: string;
}

/** A UserRequest that is saved. `answer` is set if there is one already. */
export interface AskResult {
  readonly id: string;
  readonly collection: string;
  readonly request: UserRequest;
  readonly more?: readonly {
    readonly id: string;
    readonly request: UserRequest;
  }[];
  /** Set only if all of them have one. */
  readonly answer?: string;
}

/** What the controller tells an instance. */
export interface ToInstance {
  readonly task: InstanceTask;
  /** A message for the current tasks. */
  readonly remind: { readonly text: string };
  readonly interrupt: null;
  /** Empties the context, because nothing continues with it any more. */
  readonly clear: null;
  /** The request that it waits for has a reply, given here or somewhere else. */
  readonly answered: { readonly text: string };
  /** Its tasks may cost more now. */
  readonly goOn: null;
  /** Continues what stopped because the key was rejected. */
  readonly resume: null;
  /** Until when it may act. After that, somebody else could have its tasks. */
  readonly claim: {
    readonly until: number;
    /** What its commands say that they work on. */
    readonly taskIds: readonly string[];
  };
  /** Whether it has to stand still. */
  readonly freeze: { readonly frozen: boolean };
  readonly models: InstanceSetup["models"];
  /** Loads skills and instructions again, and keeps the context. */
  readonly reload: Pick<InstanceSetup, "settings" | "trusted">;
  /** Somebody signed in to an MCP server or out of it. */
  readonly login: { readonly name: string };
  readonly console:
    | {
        readonly type: "show" | "resize";
        readonly cols: number;
        readonly rows: number;
      }
    | { readonly type: "input"; readonly data: string }
    | { readonly type: "hide" };
}

export type RequestUsage = Omit<
  UsageEntry,
  "roleId" | "instanceId" | "groupId"
>;

/** The answer to an instance that wants to send a request. */
export interface MayAsk {
  /** Set if the tasks may not cost more, in dollars. */
  readonly over?: { readonly limit: number; readonly spent: number };
}

/** What an instance tells the controller. */
export interface FromInstance {
  readonly ready: null;
  /** The person asked to end this instance. */
  readonly shutDown: null;
  readonly draw: { readonly text: string };
  /** The names of all skills that it found, also of those that are off for it. */
  readonly skills: {
    readonly names: readonly string[];
    /** Why some could not be read. */
    readonly problems: readonly string[];
  };
  /** Why some of the extensions of Pi that are on for it could not be loaded. */
  readonly extensions: { readonly problems: readonly string[] };
  /** The size of its context. 0 when empty/cleared; null when live occupancy is unknown. */
  readonly context: { readonly tokens: number | null };
  readonly entry: Entry;
  /** What a request to a model used. */
  readonly usage: RequestUsage;
  /** What it does right now. */
  readonly action: { readonly text: string };
  /** It has nothing left to do. */
  readonly settled: {
    readonly aborted: boolean;
    /** The last thing that it wrote. */
    readonly text: string;
    readonly error?: string;
    /** The key that the service rejected, if that is why it stopped. */
    readonly rejectedKey?: string;
    /** Set if it could not get a key at all. */
    readonly noAccess?: true;
  };
}

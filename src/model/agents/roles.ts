/** The roles that Atelier can fill itself. Core defines one, and Playbooks define the others. */
import {
  DECIDE_AND_SEND_WORK,
  EDIT,
  nameIn,
  type RoleLists,
  SHORT_NAME,
} from "../access/index.ts";
import type { SignalAction } from "../workspace/index.ts";
import { findRoleId } from "./role-names.ts";

/** What a new initiative starts with. It never names a model, because that is a choice of the user. */
export interface RoleDefaults {
  readonly thinking: "off" | "low" | "medium" | "high";
  /** This many instances run even if there is no task. */
  readonly min: number;
  readonly max: number;
  /** After this time without a task, an instance above the minimum stops. */
  readonly idleMinutes: number;
  /** In dollars for each task group. Null means that there is no limit. */
  readonly costLimit: number | null;
}

/**
 * The whole setup for one kind of work. An instance runs one role. The agents of the user can take
 * a role too, but they bring their own model and tools.
 */
export interface Role {
  /**
   * In the code of a Playbook or an extension, a short name such as `translator`. Atelier puts the
   * namespace in front, as in `translations.translator`.
   */
  readonly id: string;
  /** Which Playbook or extension it is from. Atelier sets this. One of Core has none. */
  readonly playbook?: string;
  readonly name: string;
  /** What it is for, in a few words. */
  readonly work: string;
  /**
   * Whether this work edits files of the project, such as code or `docs/`. Only one agent at a
   * time does that, because all agents share one folder. Pages and records do not count.
   */
  readonly editsProjectFiles: boolean;
  /** Clear the instance's context before it takes a task for this role. */
  readonly freshContext?: boolean;
  readonly systemInstructions: string;
  /**
   * When other roles should send this one a message. It then works for them in its own context
   * and has no tools that edit project files. It cannot send another one itself.
   */
  readonly answersAgents?: string;
  readonly defaults?: Partial<RoleDefaults>;
  /**
   * The permission sets that it starts with, until an admin gives it lists of its own. In code,
   * a short name is enough. Without any, it can read, comment, and change pages and records.
   */
  readonly sets?: readonly string[];
}

/** What a Playbook adds. */
export interface RoleContribution {
  readonly roles?: readonly Role[];
  /** The rules for Auto: which role gets which kind of task. The assistant gets the rest. */
  readonly auto?: Readonly<Partial<Record<SignalAction, string>>>;
}

/** The part of `PlaybookBundle` that gives a Playbook its roles. */
export interface AgentsBundle {
  /** The roles that agents can take in an initiative that uses this Playbook. */
  readonly roles?: RoleContribution;
}

/** The roles of one initiative, with those of Core. */
export interface RoleCatalog {
  readonly roles: readonly Role[];
  readonly auto: Readonly<Partial<Record<SignalAction, string>>>;
}

/** Saved with the initiative, so everyone gets them. */
export interface RoleSettings {
  readonly active: boolean;
  /** Added to the system instructions, for this initiative. */
  readonly additionalInstructions: string;
  /** Empty until someone chooses one. Tasks wait until then. */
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
   * Context/compaction and warm-reuse ceiling in tokens. Null means `DEFAULT_MAX_CONTEXT_TOKENS`.
   */
  readonly maxContextTokens: number | null;
  /**
   * The tools that this role may use, for each MCP server by name. Without an entry, it may use
   * all of them, also ones that the server adds later. An empty list turns the server off.
   */
  readonly mcpTools: Readonly<Record<string, readonly string[]>>;
  /** The names of the skills that this role does not get. New skills are on. */
  readonly skillsOff: readonly string[];
  /**
   * A longer output of a command, script, file, or search is shortened. Null means the default,
   * and 0 turns this limit off.
   */
  readonly outputLines: number | null;
  /** The same for its size. */
  readonly outputKb: number | null;
  /** How many of the first and of the last lines the agent then sees. Null means the default. */
  readonly outputShownLines: number | null;
}

/** The file of a role. What it may do is apart from its settings, because more of it has to wait. */
export type SavedRoleSettings = Partial<RoleSettings> & RoleLists;

/** The permission sets of a role without lists of its own. */
export const startingSets = ({ sets }: Pick<Role, "sets">): readonly string[] =>
  sets ?? [EDIT];

/** Default per-agent context/compaction threshold when `maxContextTokens` is null. */
export const DEFAULT_MAX_CONTEXT_TOKENS = 400_000;

/** What applies while the settings for large outputs are empty. */
export const DEFAULT_OUTPUT_SETTINGS = {
  outputLines: 350,
  outputKb: 10,
  outputShownLines: 50,
} as const;

/** Pi cuts an output there before Atelier sees it, so a higher limit would not do anything. */
export const PI_OUTPUT_LIMITS = { lines: 2000, kb: 50 } as const;

/** What a person uses instead of the shared settings, on their machine. */
export type PersonalSettings = Partial<
  Pick<RoleSettings, "model" | "thinking">
> & {
  /**
   * The extensions of their setup of Pi that the role loads, by the name of the file or folder.
   * An extension can run any code, so this is never shared. All others are off.
   */
  readonly extensionsOn?: readonly string[];
};

/** What an agent of a role runs with. */
export type RunSettings = RoleSettings & {
  readonly extensionsOn: readonly string[];
};

/** Where the value of a setting comes from. */
export type SettingOrigin = "default" | "shared" | "yours";

/** The settings that a role runs with, and where each one comes from. */
export interface EffectiveSettings {
  /** Your own choices on top of the shared settings. */
  readonly settings: RunSettings;
  /** What everyone gets. */
  readonly shared: RoleSettings;
  readonly personal: PersonalSettings;
  /** What its shared file says that it may do. */
  readonly lists: RoleLists;
  readonly origins: Readonly<Record<keyof RoleSettings, SettingOrigin>>;
}

/** The roles that run for an initiative. The web app renews this while they do. */
export interface ActiveAgents {
  readonly roles: readonly {
    readonly id: string;
    /** Why it cannot start yet, such as a missing model. Its tasks wait for it. */
    readonly problem?: string;
  }[];
  /** The ids of the instances that exist. */
  readonly instances: readonly string[];
  /** The controller that runs them, so that no second one starts while the web app is away. */
  readonly controllerId?: string;
  /** After this, they count as stopped. */
  readonly expiresAt: string;
}

export const DEFAULT_ROLE_DEFAULTS: RoleDefaults = {
  thinking: "off",
  min: 0,
  max: 1,
  idleMinutes: 30,
  costLimit: 1,
};

export const ASSISTANT_ID = "assistant";

export const CORE_ROLES: RoleCatalog = {
  roles: [
    {
      id: ASSISTANT_ID,
      name: "Assistant",
      work: "Chat, explanations about the project, and small mixed tasks",
      editsProjectFiles: false,
      systemInstructions:
        "You help with whatever the user asks. Answer from the workspace and the project, and say where you found it. If a task needs the user's input, ask for it.",
      defaults: { thinking: "medium", min: 1, max: 3 },
      // It adds skills and tools, and needs its shell for that.
      sets: [DECIDE_AND_SEND_WORK],
    },
  ],
  auto: {},
};

/**
 * Adds the roles of a Playbook or an extension to a catalog, with its id as their namespace.
 * Throws if a name is taken or unknown, and then adds nothing.
 */
export function extendRoleCatalog(
  base: RoleCatalog,
  added: RoleContribution,
  namespace: string,
): RoleCatalog {
  const roles = [...base.roles];
  for (const role of added.roles ?? []) {
    if (!SHORT_NAME.test(role.id)) {
      throw new Error(
        `Invalid role name "${role.id}": must match ${SHORT_NAME}. Atelier puts "${namespace}." in front.`,
      );
    }
    const id = nameIn(namespace, role.id);
    if (roles.some((r) => r.id === id)) {
      throw new Error(`There is already a role named "${id}".`);
    }
    const { min, max } = { ...DEFAULT_ROLE_DEFAULTS, ...role.defaults };
    if (min < 0 || max < 1 || min > max) {
      throw new Error(
        `The role "${role.id}" needs a maximum of at least 1 that is not below its minimum.`,
      );
    }
    roles.push({ ...role, id, playbook: namespace });
  }
  const auto = { ...base.auto };
  for (const [action, name] of Object.entries(added.auto ?? {})) {
    const roleId = name && findRoleId(roles, name, namespace);
    if (!roleId) {
      throw new Error(
        `The rule for "${action}" names the unknown role "${name}".`,
      );
    }
    if (auto[action] && auto[action] !== roleId) {
      throw new Error(`There is already a rule for "${action}".`);
    }
    auto[action] = roleId;
  }
  return { roles, auto };
}

/** The role that Auto chooses for a task without a role from its origin. */
export const autoRoleFor = (
  catalog: RoleCatalog,
  action: SignalAction,
): string => catalog.auto[action] ?? ASSISTANT_ID;

/** Combines what the role starts with, what the initiative saved, and your own choices. */
export function effectiveSettings(
  role: Role,
  { allow, block, ...saved }: SavedRoleSettings = {},
  personal: PersonalSettings = {},
): EffectiveSettings {
  const { thinking, min, max, idleMinutes, costLimit } = {
    ...DEFAULT_ROLE_DEFAULTS,
    ...role.defaults,
  };
  const start: RoleSettings = {
    active: true,
    additionalInstructions: "",
    model: "",
    thinking,
    shell: true,
    min,
    max,
    idleMinutes,
    costLimit,
    maxContextTokens: null,
    mcpTools: {},
    skillsOff: [],
    outputLines: null,
    outputKb: null,
    outputShownLines: null,
  };
  const shared = { ...start, ...saved };
  const originOf = (key: string): SettingOrigin =>
    key in personal ? "yours" : key in saved ? "shared" : "default";
  return {
    settings: { ...shared, extensionsOn: [], ...personal },
    shared,
    personal,
    lists: { ...(allow ? { allow } : {}), ...(block ? { block } : {}) },
    origins: Object.fromEntries(
      Object.keys(start).map((key) => [key, originOf(key)]),
    ) as EffectiveSettings["origins"],
  };
}

/**
 * Why a role cannot run with these settings, or undefined if it can. `offered` are the models
 * of its access, or null if they are not known yet.
 */
export function settingsProblem(
  role: Role,
  { settings, origins }: EffectiveSettings,
  offered: readonly string[] | null,
): string | undefined {
  const { model } = settings;
  if (!model) return `The ${role.name.toLowerCase()} has no model yet`;
  if (!offered || offered.includes(model)) return undefined;
  return origins.model === "yours"
    ? `Your access does not offer "${model}", which you chose for the ${role.name.toLowerCase()}`
    : `Your access does not offer "${model}", the shared model of the ${role.name.toLowerCase()}. Choose one for yourself in its settings`;
}

/**
 * Supplies the key for the models from an extension, for example with the login of a company.
 * It runs in the controller, and only after the user allowed it.
 */
export interface ModelKeySupplier {
  readonly getKey: (request: {
    readonly initiativeId: string;
    /** The role that needs it. Empty when the shared access is checked. */
    readonly roleId: string;
    /** Whether the service rejected the previous key. */
    readonly rejected: boolean;
    readonly signal: AbortSignal;
  }) => Promise<{
    readonly key: string;
    /** When it expires, as an ISO date. Atelier asks again shortly before. */
    readonly expiresAt?: string;
  }>;
}

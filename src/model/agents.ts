/** The agents that Atelier can run. Core defines one, and Playbooks define the others. */
import type { SignalAction } from "./signals.ts";

/** The name of a kind of work. It decides who gets a plan step, and gives no rights. */
export interface Capability {
  readonly id: string;
  readonly description: string;
  /**
   * Whether this work edits files of the project, such as code or `docs/`. Only one agent at a
   * time does that, because all agents share one folder. Pages and records do not count.
   */
  readonly editsProjectFiles: boolean;
}

/** What a new initiative starts with. It never names a model, because that is a choice of the user. */
export interface AgentDefaults {
  readonly thinking: "off" | "low" | "medium" | "high";
  /** This many instances run even if there is no task. */
  readonly min: number;
  readonly max: number;
  /** After this time without a task, an instance above the minimum stops. */
  readonly idleMinutes: number;
  /** In dollars for each task group. Null means that there is no limit. */
  readonly costLimit: number | null;
}

export interface AgentDefinition {
  readonly id: string;
  readonly name: string;
  /** What it is for, in a few words. */
  readonly work: string;
  readonly capabilities: readonly string[];
  readonly systemInstructions: string;
  readonly defaults?: Partial<AgentDefaults>;
}

/** What a Playbook adds. */
export interface AgentContribution {
  readonly capabilities?: readonly Capability[];
  readonly agents?: readonly AgentDefinition[];
  /** The rules for Auto: which agent gets which kind of request. The assistant gets the rest. */
  readonly auto?: Readonly<Partial<Record<SignalAction, string>>>;
}

/** The agents of one initiative, with those of Core. */
export interface AgentCatalog {
  readonly capabilities: readonly Capability[];
  readonly agents: readonly AgentDefinition[];
  readonly auto: Readonly<Partial<Record<SignalAction, string>>>;
}

/** The built-in agents that run for an initiative. The web app renews this while they do. */
export interface ActiveAgents {
  readonly agents: readonly {
    readonly id: string;
    /** Why it cannot start yet, such as a missing model. Its tasks wait for it. */
    readonly problem?: string;
  }[];
  /** The ids of the instances that exist. */
  readonly instances: readonly string[];
  /** After this, the agents count as stopped. */
  readonly expiresAt: string;
}

export const DEFAULT_AGENT_DEFAULTS: AgentDefaults = {
  thinking: "off",
  min: 0,
  max: 1,
  idleMinutes: 30,
  costLimit: 1,
};

export const ASSISTANT_ID = "assistant";

export const CORE_AGENTS: AgentCatalog = {
  capabilities: [
    {
      id: "general",
      description: "Chat, questions, and small mixed requests",
      editsProjectFiles: false,
    },
  ],
  agents: [
    {
      id: ASSISTANT_ID,
      name: "Assistant",
      work: "Chat, questions about the project, and small mixed requests",
      capabilities: ["general"],
      systemInstructions:
        "You help with whatever the user asks. Answer from the workspace and the project, and say where you found it. If a request needs a decision, ask the user instead of deciding.",
      defaults: { min: 1, max: 3 },
    },
  ],
  auto: {},
};

const ID = /^[a-z0-9][a-z0-9.-]*$/;

/**
 * Adds agents to a catalog. Throws if a name is taken or unknown, and then adds nothing. Two
 * Playbooks can share a definition, so the same one again is fine.
 */
export function extendAgentCatalog(
  base: AgentCatalog,
  added: AgentContribution,
): AgentCatalog {
  const capabilities = [...base.capabilities];
  for (const capability of added.capabilities ?? []) {
    if (capabilities.includes(capability)) continue;
    assertNew("capability", capability.id, capabilities);
    capabilities.push(capability);
  }
  const agents = [...base.agents];
  for (const agent of added.agents ?? []) {
    if (agents.includes(agent)) continue;
    assertNew("agent", agent.id, agents);
    if (agent.capabilities.length === 0) {
      throw new Error(`The agent "${agent.id}" needs at least one capability.`);
    }
    for (const id of agent.capabilities) {
      if (!capabilities.some((c) => c.id === id)) {
        throw new Error(
          `The agent "${agent.id}" has the unknown capability "${id}".`,
        );
      }
    }
    const { min, max } = { ...DEFAULT_AGENT_DEFAULTS, ...agent.defaults };
    if (min < 0 || max < 1 || min > max) {
      throw new Error(
        `The agent "${agent.id}" needs a maximum of at least 1 that is not below its minimum.`,
      );
    }
    agents.push(agent);
  }
  const auto = { ...base.auto };
  for (const [action, agentId] of Object.entries(added.auto ?? {})) {
    if (!agents.some((a) => a.id === agentId)) {
      throw new Error(
        `The rule for "${action}" names the unknown agent "${agentId}".`,
      );
    }
    if (auto[action] && auto[action] !== agentId) {
      throw new Error(`There is already a rule for "${action}".`);
    }
    auto[action] = agentId;
  }
  return { capabilities, agents, auto };
}

function assertNew(
  kind: "agent" | "capability",
  id: string,
  existing: readonly { readonly id: string }[],
): void {
  if (!ID.test(id)) {
    throw new Error(`Invalid ${kind} name "${id}": must match ${ID}.`);
  }
  if (existing.some((e) => e.id === id)) {
    throw new Error(
      `There is already ${kind === "agent" ? "an" : "a"} ${kind} named "${id}".`,
    );
  }
}

/** The agent that Auto chooses for a request. Plan steps go by their capability instead. */
export const autoAgentFor = (
  catalog: AgentCatalog,
  action: SignalAction,
): string => catalog.auto[action] ?? ASSISTANT_ID;

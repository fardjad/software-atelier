/** The agents that the user runs, as far as their listeners say who they are. */
import {
  EXTERNAL_AGENT_ID,
  type ExternalAgent,
  type ExternalAgentProfile,
  type ExternalAgentState,
  externalAgentStatus,
} from "../../../model/index.ts";
import type { ExternalAgentHost } from "./ports/host.ts";
import type { ExternalAgentStore } from "./ports/store.ts";

const isSameProfile = (a: ExternalAgentProfile, b: ExternalAgentProfile) =>
  a.name === b.name &&
  [...(a.roles ?? [])].sort().join() === [...(b.roles ?? [])].sort().join();

/** A listener that says nothing for this long is gone. */
export const LISTENING_TTL_MS = 30_000;

export class ManageExternalAgents {
  readonly #store: ExternalAgentStore;
  readonly #host: ExternalAgentHost;

  constructor(ports: {
    readonly store: ExternalAgentStore;
    readonly host: ExternalAgentHost;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
  }

  /** The agents that the user runs in any initiative, with those that are not there now. */
  listExternalAgents(): Promise<readonly ExternalAgentState[]> {
    return this.#store.readTogether(() => this.#externalAgents());
  }

  async #externalAgents(): Promise<readonly ExternalAgentState[]> {
    const agents = await this.#store.getExternalAgents();
    if (agents.length === 0) return [];
    const signals = await this.#store.listSignals();
    return agents.map((agent) => {
      const { listeningUntil: _until, before: _before, ...rest } = agent;
      return { ...rest, status: externalAgentStatus(agent, signals) };
    });
  }

  /**
   * A listener says who it is. It repeats this before `ttlMs` is over. Returns the agent with what
   * the user changed.
   */
  async announceExternalAgent(
    agent: Omit<ExternalAgent, "listeningUntil" | "before">,
    ttlMs: number = LISTENING_TTL_MS,
  ): Promise<ExternalAgent> {
    const { id, initiativeId, roles } = agent;
    if (!EXTERNAL_AGENT_ID.test(id)) {
      throw new Error(
        `Invalid agent "${id}": use lowercase letters, digits, dots, and dashes, such as claude-code.`,
      );
    }
    if (this.#host.allRoles().some((r) => r.id === id)) {
      throw new Error(
        `"${id}" is a role in Atelier. Use another name for the external agent.`,
      );
    }
    this.#checkRoles(roles);
    return this.#store.runExclusive(async () => {
      await this.#host.requireInitiative(initiativeId);
      const agents = await this.#store.getExternalAgents();
      const isSame = (a: ExternalAgent) =>
        a.id === id && a.initiativeId === initiativeId;
      const listeningUntil = new Date(Date.now() + ttlMs).toISOString();
      const saved = agents.find(isSame);
      const keepsChange =
        saved?.before !== undefined &&
        [saved.before, saved].some((p) => isSameProfile(p, agent));
      const { name: _name, roles: _roles, ...rest } = agent;
      const profile = keepsChange ? saved : agent;
      const next: ExternalAgent = {
        ...rest,
        name: profile.name,
        ...(profile.roles ? { roles: profile.roles } : {}),
        ...(keepsChange && saved.before ? { before: saved.before } : {}),
        listeningUntil,
      };
      await this.#store.saveExternalAgents(
        agents.some(isSame)
          ? agents.map((a) => (isSame(a) ? next : a))
          : [...agents, next],
      );
      return next;
    });
  }

  /**
   * Changes the name and the roles of an agent in this initiative. Its id stays, so threads
   * and tasks that wait for it still find it.
   */
  async changeExternalAgent(
    id: string,
    profile: ExternalAgentProfile,
  ): Promise<void> {
    const name = profile.name.trim();
    if (!name) throw new Error("The agent needs a name.");
    this.#checkRoles(profile.roles);
    await this.#store.runExclusive(async () => {
      const { id: initiativeId } = await this.#store.getInitiative();
      const agents = await this.#store.getExternalAgents();
      const here = agents.filter((a) => a.initiativeId === initiativeId);
      const agent = here.find((a) => a.id === id);
      if (!agent) throw new Error(`There is no external agent "${id}".`);
      const others = [
        ...(await this.#host.roles()).roles,
        ...here.filter((a) => a !== agent),
      ];
      if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Another agent is called ${name} already.`);
      }
      const { roles: _roles, ...rest } = agent;
      const next: ExternalAgent = {
        ...rest,
        name,
        ...(profile.roles?.length ? { roles: profile.roles } : {}),
        before: agent.before ?? {
          name: agent.name,
          ...(agent.roles ? { roles: agent.roles } : {}),
        },
      };
      await this.#store.saveExternalAgents(
        agents.map((a) => (a === agent ? next : a)),
      );
      this.#host.notify("signal-updated");
    });
  }

  #checkRoles(roles: readonly string[] | undefined): void {
    const known = new Set(this.#host.allRoles().map((r) => r.id));
    const unknown = roles?.find((r) => !known.has(r));
    if (unknown) {
      throw new Error(
        `Unknown role "${unknown}". Known: ${[...known].sort().join(", ")}.`,
      );
    }
  }

  /** Takes an agent that is not there from the list. It comes back when it listens again. */
  async forgetExternalAgent(id: string): Promise<void> {
    await this.#store.runExclusive(async () => {
      const initiativeId = await this.#store.currentInitiativeId();
      const isSame = (a: Pick<ExternalAgent, "id" | "initiativeId">) =>
        a.id === id && a.initiativeId === initiativeId;
      const agent = (await this.listExternalAgents()).find(isSame);
      if (!agent) throw new Error(`There is no external agent "${id}".`);
      if (agent.status !== "away") {
        throw new Error(
          `${agent.name} is still there. Stop its listener first.`,
        );
      }
      const agents = await this.#store.getExternalAgents();
      await this.#store.saveExternalAgents(agents.filter((a) => !isSame(a)));
      this.#host.notify("signal-updated");
    });
  }

  /**
   * Says that the external agent of a claim is still there, so that it can finish its work and
   * listen again without looking gone in between.
   */
  async stayForNext(claimId: string): Promise<ExternalAgent | undefined> {
    const signals = await this.#store.listSignals();
    const agents = await this.#store.getExternalAgents();
    const agent = agents.find((a) =>
      signals.some(
        (s) =>
          s.initiativeId === a.initiativeId &&
          s.tasks.some(
            (t) => t.claimId === claimId && !t.instance && t.agent === a.id,
          ),
      ),
    );
    if (!agent) return undefined;
    const { listeningUntil: _until, before: _before, ...rest } = agent;
    await this.announceExternalAgent(rest);
    return agent;
  }
}

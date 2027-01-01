/** The agents that the user runs, as far as their listeners say who they are. */
import {
  commandNameOf,
  EXTERNAL_AGENT_ID,
  type ExternalAgent,
  type ExternalAgentProfile,
  type ExternalAgentState,
  externalAgentStatus,
  shortName,
} from "../../../model/index.ts";
import { AccessDeniedError } from "../../access/index.ts";
import type { ExternalAgentHost } from "./ports/host.ts";
import type { ExternalAgentStore } from "./ports/store.ts";

const isSameProfile = (a: ExternalAgentProfile, b: ExternalAgentProfile) =>
  a.name === b.name &&
  Boolean(a.shared) === Boolean(b.shared) &&
  [...(a.roles ?? [])].sort().join() === [...(b.roles ?? [])].sort().join();

/** One from before the login has no owner. It is forgotten until it listens again. */
export const withOwner = (
  agents: readonly ExternalAgent[],
  hasLogin: boolean,
): readonly ExternalAgent[] =>
  hasLogin ? agents.filter((a) => a.owner) : agents;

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

  async #agents(): Promise<readonly ExternalAgent[]> {
    return withOwner(
      await this.#store.getExternalAgents(),
      this.#host.hasLogin(),
    );
  }

  async #externalAgents(): Promise<readonly ExternalAgentState[]> {
    const agents = await this.#agents();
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
    const command = commandNameOf(id);
    if (!EXTERNAL_AGENT_ID.test(command)) {
      throw new Error(
        `Invalid agent "${command}": use lowercase letters, digits, dots, and dashes, such as claude-code.`,
      );
    }
    // Code can name a role by its short name, so that one is taken too.
    if (
      this.#host
        .allRoles()
        .some((r) => [r.id, shortName(r.id)].includes(command))
    ) {
      throw new Error(
        `"${command}" is a role in Atelier. Use another name for the external agent.`,
      );
    }
    this.#checkRoles(roles);
    return this.#store.runExclusive(async () => {
      await this.#host.requireInitiative(initiativeId);
      const agents = await this.#agents();
      const isSame = (a: ExternalAgent) =>
        a.id === id && a.initiativeId === initiativeId;
      const listeningUntil = new Date(Date.now() + ttlMs).toISOString();
      const saved = agents.find(isSame);
      const keepsChange =
        saved?.before !== undefined &&
        [saved.before, saved].some((p) => isSameProfile(p, agent));
      const { name: _name, roles: _roles, shared: _shared, ...rest } = agent;
      const profile = keepsChange ? saved : agent;
      const next: ExternalAgent = {
        ...rest,
        name: profile.name,
        ...(profile.roles ? { roles: profile.roles } : {}),
        ...(profile.shared ? { shared: true } : {}),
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
   * Changes the name and the roles of an agent in this initiative, and whether it is shared. Its
   * id stays, so threads and tasks that wait for it still find it. Only its owner can do this,
   * because a shared agent runs what others send with the files and keys of its owner.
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
      const agents = await this.#agents();
      const here = agents.filter((a) => a.initiativeId === initiativeId);
      const agent = here.find((a) => a.id === id);
      if (!agent) throw new Error(`There is no external agent "${id}".`);
      if (!this.#isOwner(agent)) {
        throw new AccessDeniedError(
          `Only ${agent.owner?.name} can change ${agent.name}. Nothing was changed.`,
        );
      }
      const others = [
        ...(await this.#host.roles()).roles,
        ...here.filter(
          (a) => a !== agent && a.owner?.actorId === agent.owner?.actorId,
        ),
      ];
      if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Another agent is called ${name} already.`);
      }
      const { roles: _roles, shared: _shared, ...rest } = agent;
      const next: ExternalAgent = {
        ...rest,
        name,
        ...(profile.roles?.length ? { roles: profile.roles } : {}),
        ...(profile.shared ? { shared: true } : {}),
        before: agent.before ?? {
          name: agent.name,
          ...(agent.roles ? { roles: agent.roles } : {}),
          ...(agent.shared ? { shared: true } : {}),
        },
      };
      await this.#store.saveExternalAgents(
        agents.map((a) => (a === agent ? next : a)),
      );
      this.#host.notify("signal-updated", `Changed the agent "${name}"`);
    });
  }

  #isOwner({ owner }: Pick<ExternalAgent, "owner">): boolean {
    const actor = this.#host.actor();
    return !actor || actor.actorId === owner?.actorId;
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
      if (!this.#isOwner(agent) && !this.#host.may("admin")) {
        throw new AccessDeniedError(
          `Only ${agent.owner?.name} or an admin can remove ${agent.name}. Nothing was changed.`,
        );
      }
      if (agent.status !== "away") {
        throw new Error(
          `${agent.name} is still there. Stop its listener first.`,
        );
      }
      const agents = await this.#agents();
      await this.#store.saveExternalAgents(agents.filter((a) => !isSame(a)));
      this.#host.notify("signal-updated", `Removed the agent "${agent.name}"`);
    });
  }

  /**
   * Says that the external agent of a claim is still there, so that it can finish its work and
   * listen again without looking gone in between.
   */
  async stayForNext(claimId: string): Promise<ExternalAgent | undefined> {
    const signals = await this.#store.listSignals();
    const agents = await this.#agents();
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

/** The agents that the user runs, such as Claude Code. Atelier only knows what their listeners say. */
import type { Signal, SignalTarget } from "../signals/index.ts";

export const EXTERNAL_AGENT_ID = /^[a-z0-9][a-z0-9.-]*$/;

/** What the user can change while the agent is connected. */
export type ExternalAgentProfile = Pick<ExternalAgent, "name" | "roles">;

export interface ExternalAgent {
  readonly id: string;
  /** It only gets work of this one. The same id in another initiative is another agent. */
  readonly initiativeId: string;
  /** What the user sees. */
  readonly name: string;
  /** The roles that it takes. Without this field, it takes all of them. */
  readonly roles?: readonly string[];
  /**
   * Set if the user changed the name or the roles. This is what the listener said before,
   * so an agent that repeats its old command does not undo the change.
   */
  readonly before?: ExternalAgentProfile;
  /** Set if it only listens for one kind of signal. */
  readonly target?: SignalTarget;
  /** Until then, it counts as listening. Its listener renews this. */
  readonly listeningUntil: string;
}

/**
 * Whether it can get a task now. An agent that works has often no listener, because
 * `atelier listen --once` ends with each signal.
 */
export type ExternalAgentStatus = "listening" | "working" | "away";

export interface ExternalAgentState
  extends Omit<ExternalAgent, "listeningUntil" | "before"> {
  readonly status: ExternalAgentStatus;
}

export function externalAgentStatus(
  agent: ExternalAgent,
  signals: readonly Signal[],
  now: number = Date.now(),
): ExternalAgentStatus {
  const works = signals.some(
    (s) =>
      s.initiativeId === agent.initiativeId &&
      s.tasks.some(
        (t) =>
          t.status === "running" &&
          !t.instance &&
          t.agent === agent.id &&
          Date.parse(t.claimExpiresAt ?? "") > now,
      ),
  );
  if (works) return "working";
  return Date.parse(agent.listeningUntil) > now ? "listening" : "away";
}

/** Whether it takes this role. Null means that any agent can do the work. */
export const isAble = (
  agent: Pick<ExternalAgent, "roles">,
  role: string | null,
): boolean => !agent.roles || !role || agent.roles.includes(role);

/** Makes an id from the name that the user chose. It is empty if the name has nothing to use. */
export const externalAgentIdFrom = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");

/** The agents that the user runs, such as Claude Code. Atelier only knows what their listeners say. */
import type { ActorId, ActorRef } from "../access/index.ts";
import type { Sending, Signal, SignalTarget } from "../signals/index.ts";

export const EXTERNAL_AGENT_ID = /^[a-z0-9][a-z0-9.-]*$/;

/** What the user can change while the agent is connected. */
export type ExternalAgentProfile = Pick<
  ExternalAgent,
  "name" | "roles" | "shared"
>;

export interface ExternalAgent {
  /** What tasks, comments, and threads name. See `externalAgentIdOf`. */
  readonly id: string;
  /** The person whose key it uses. Missing without a login. */
  readonly owner?: Pick<ActorRef, "actorId" | "name">;
  /** Whether other people can send it work. Otherwise only its owner can, and also no admin. */
  readonly shared?: true;
  /** It only gets work of this one. The same id in another initiative is another agent. */
  readonly initiativeId: string;
  /** What the user sees. */
  readonly name: string;
  /** The roles that it takes. Without this field, it takes all of them. */
  readonly roles?: readonly string[];
  /**
   * Set if the user changed something. This is what the listener said before,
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

/**
 * The agents of two people can have the same name, so the id of each also has its owner. The part
 * in front is what the agent calls itself in commands.
 */
export const externalAgentIdOf = (name: string, owner?: ActorId): string =>
  owner ? `${name}@${owner}` : name;

/** What an agent calls itself in commands. The id of a role stays as it is. */
export const commandNameOf = (id: string): string => id.split("@", 1)[0] ?? id;

/**
 * Whether an agent may get work with a login. Its owner has to be everybody whose work it
 * is. A shared agent gets the work of others only if somebody chose it.
 */
export function mayGetWork(
  { owner, shared }: Pick<ExternalAgent, "owner" | "shared">,
  { sender = [], beforeLogin }: Sending,
  {
    isChosen,
    self,
  }: {
    readonly isChosen: boolean;
    /** Who runs the web app. Work from before the login counts as theirs. */
    readonly self?: ActorId | undefined;
  },
): boolean {
  if (shared && isChosen) return true;
  const people = sender
    .filter(({ kind }) => kind !== "agent")
    .map(({ actorId }) => actorId);
  if (beforeLogin && self) people.push(self);
  return people.length > 0 && people.every((id) => id === owner?.actorId);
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

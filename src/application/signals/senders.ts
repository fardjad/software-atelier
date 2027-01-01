/** Who sends work, and whether they still may when an agent wants to take it. */
import {
  type ActorRef,
  type Comment,
  isPerson,
  isSameActor,
  type Need,
  SEND_WORK,
  type Sending,
  type Signal,
  sendingAfter,
  type Task,
  type TaskOrigin,
} from "../../model/index.ts";
import { AccessDeniedError, type CheckActors } from "../access/index.ts";
import { nowIso } from "./signal-rules.ts";

export interface SenderHost {
  /** Undefined without a login. Then nobody is known, and all work runs. */
  login(): Pick<CheckActors, "stillMay" | "whoIsTrusted"> | undefined;
  /** Whoever asks now. Undefined also for code that runs by itself. */
  actor(): ActorRef | undefined;
  /** The ids of the tasks that an agent says it works on. */
  workingOn(): readonly string[];
  /** Whether whoever asks now may do something in an initiative. */
  mayIn(initiative: string, need: Need): boolean;
  /** Null if the initiative is not here, for example because of another branch. */
  findInitiative(id: string): Promise<{ readonly localName: string } | null>;
}

export class Senders {
  readonly #host: SenderHost;

  constructor(host: SenderHost) {
    this.#host = host;
  }

  /** Whoever asks now, if somebody does. */
  caller(): ActorRef | undefined {
    return this.#host.actor();
  }

  /** Who the work is from that somebody sends now. */
  async ofCall(
    signals: readonly Signal[],
    initiativeId: string,
  ): Promise<Sending> {
    if (!this.#host.login()) return {};
    const actor = this.#host.actor();
    if (!actor) return this.#marked({}, initiativeId);
    const behind = isPerson(actor) ? [] : this.#workOf(signals);
    const sender = [actor, ...behind.flatMap((task) => task.sender ?? [])];
    return this.#marked({ sender: unique(sender) }, initiativeId);
  }

  /**
   * Who the work is from that Atelier sends by itself, because the task of `origin` is done. It is
   * from whoever sent that task, but only if the caller has it. A person who starts it with a
   * click sends it.
   */
  async following(
    origin: TaskOrigin,
    signals: readonly Signal[],
    initiativeId: string,
  ): Promise<Sending> {
    const actor = this.#host.actor();
    const before =
      actor && !isPerson(actor)
        ? signals
            .filter((s) => s.initiativeId === initiativeId)
            .flatMap((s) => s.tasks)
            .findLast(
              (t) =>
                t.origin?.kind === origin.kind &&
                t.origin.id === origin.id &&
                holds(actor, t),
            )
        : undefined;
    return before
      ? this.#marked(sendingAfter(before), initiativeId)
      : this.ofCall(signals, initiativeId);
  }

  /**
   * Who a task is from once somebody replied to what its agent asked. Whoever replied counts too,
   * because the agent gets their words. `isRefused` says whether the agent may not get them.
   */
  async withReply<T extends Task>(
    task: T,
    by: readonly ActorRef[],
    initiativeId: string,
    isRefused: (task: T) => boolean,
  ): Promise<T> {
    if (!this.#host.login()) return task;
    const actor = this.#host.actor();
    // Not every record says who settled it. A person who changes one just now did.
    const people = by.length > 0 ? by : actor && isPerson(actor) ? [actor] : [];
    const sender = unique([...(task.sender ?? []), ...people]);
    const next = { ...task, ...(sender.length > 0 ? { sender } : {}) };
    return (await this.mayRun(next, initiativeId)) !== false && !isRefused(next)
      ? next
      : { ...next, waitsForSenderSince: nowIso() };
  }

  /**
   * Whether everybody who sent this may still send work. An agent gets it only then. `no-answer`
   * if nobody knows it now, so that the work goes on by itself once somebody does.
   */
  async mayRun(
    { sender = [], beforeLogin }: Sending,
    initiativeId: string,
  ): Promise<boolean | "no-answer"> {
    const login = this.#host.login();
    if (!login) return true;
    if (sender.length === 0) return beforeLogin ?? false;
    const initiative = await this.#host.findInitiative(initiativeId);
    if (!initiative) return false;
    for (const actor of sender) {
      const may = await login.stillMay(actor, SEND_WORK, initiative.localName);
      if (may !== true) return may;
    }
    return true;
  }

  /**
   * Fails unless whoever asks may work here and has this claim. The id of a claim is no secret:
   * everybody who can read the workspace sees it.
   */
  async checkHolder(signal: Signal, claimId: string): Promise<void> {
    const actor = this.#host.actor();
    if (!this.#host.login() || !actor) return;
    const initiative = await this.#host.findInitiative(signal.initiativeId);
    if (!initiative || !this.#host.mayIn(initiative.localName, "take-work")) {
      throw new AccessDeniedError(
        "You may not take work in this initiative. Nothing was changed.",
      );
    }
    const isTheirs = signal.tasks.every(
      (t) => t.claimId !== claimId || this.isHeldByCaller(t),
    );
    if (isTheirs) return;
    throw new AccessDeniedError(
      `The claim "${claimId}" belongs to somebody else. Nothing was changed.`,
    );
  }

  /** Whether whoever asks claimed a task. Nobody knows that of one from before the login. */
  isHeldByCaller(task: Task): boolean {
    const actor = this.#host.actor();
    return (
      !this.#host.login() || !actor || !task.claimedBy || holds(actor, task)
    );
  }

  /** Whether somebody could still use all of these keys as before, apart from their end date. */
  async areTrusted(actors: readonly ActorRef[]): Promise<boolean> {
    const trusted = await this.#host.login()?.whoIsTrusted();
    return !trusted || actors.every(trusted);
  }

  /** Without comments that nobody sent yet and whose author may not send any. */
  async withoutUnsent(
    comments: readonly Comment[],
    initiativeId: string,
  ): Promise<readonly Comment[]> {
    if (!this.#host.login()) return comments;
    const kept: Comment[] = [];
    for (const comment of comments) {
      const sender = wordsOf(comment);
      if (
        !isUnsent(comment) ||
        (await this.mayRun({ sender }, initiativeId)) === true
      ) {
        kept.push(comment);
      }
    }
    return kept;
  }

  /** The tasks that an agent works on. Naming one only adds people who have to be allowed. */
  #workOf(signals: readonly Signal[]): readonly Task[] {
    const tasks = signals.flatMap((s) => s.tasks);
    return this.#host.workingOn().map((id) => {
      const task = tasks.find((t) => t.id === id);
      if (task) return task;
      throw new Error(`There is no task "${id}". Nothing was sent.`);
    });
  }

  async #marked(sending: Sending, initiativeId: string): Promise<Sending> {
    // An agent asks again before it takes the work, so that no answer is no refusal here.
    return (await this.mayRun(sending, initiativeId)) !== false
      ? sending
      : { ...sending, waitsForSenderSince: nowIso() };
  }
}

/**
 * Whether nobody sent the words of a comment. Its status does not tell, because its author can
 * choose that. What a role replies goes to no agent as a task, so it counts as sent.
 */
const isUnsent = ({ status, signalId, actor }: Comment): boolean =>
  status === "queued" ||
  status === "draft" ||
  (signalId === undefined && actor !== undefined && actor.kind !== "agent");

/** Everybody whose words a comment has. Nobody if it is from before the login. */
export const wordsOf = ({
  actor,
  editedBy,
}: Pick<Comment, "actor" | "editedBy">): readonly ActorRef[] =>
  actor ? [actor, ...(editedBy ? [editedBy] : [])] : [];

const unique = (actors: readonly ActorRef[]): readonly ActorRef[] =>
  actors.filter(
    (actor, i) =>
      actors.findIndex(
        (other) => other.keyId === actor.keyId && isSameActor(other, actor),
      ) === i,
  );

/** The controller claims for its roles, so a role has what its controller claimed. */
const holds = (actor: ActorRef, { claimedBy }: Task): boolean =>
  claimedBy !== undefined &&
  (actor.kind === "agent"
    ? claimedBy.kind === "controller" && claimedBy.keyId === actor.keyId
    : isSameActor(claimedBy, actor));

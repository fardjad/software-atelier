/** Hands out the work in signals, and keeps the claims on it. */
import {
  asNewTask,
  awaitedRecords,
  type CollectionRecordsMap,
  createTasks,
  DEFAULT_CLAIM_MS,
  extractPageHeadings,
  extractSavedPageText,
  findQuote,
  isTaskClaimable,
  MESSAGE_ACTION,
  type NewTask,
  pageArtifactId,
  type Signal,
  type SignalTarget,
  type Task,
  type TaskDelivery,
  type TaskOrigin,
  type TaskOriginHandler,
  withTasks,
} from "../../../model/index.ts";
import type { Claimant, InstanceClaimant } from "../claimant.ts";
import { contextText } from "../origin-overview.ts";
import { delivered, existingRecords, readRecords } from "../records.ts";
import type { Senders } from "../senders.ts";
import {
  closeTask,
  expiredEdits,
  extendClaim,
  findSignal,
  findSignalOf,
  holdsClaim,
  INSTANCE_GONE,
  isAwaitedBy,
  isLostMessage,
  lostClaim,
  makeId,
  nowIso,
  withoutClaim,
} from "../signal-rules.ts";
import { artifactOf } from "../tasks.ts";
import { threadOf, threadText } from "../threads.ts";
import { earlierChanges } from "./earlier-changes.ts";
import type { ClaimContext } from "./ports/context.ts";
import type { ClaimHost } from "./ports/host.ts";
import type { ClaimLifecycle } from "./ports/lifecycle.ts";
import type { ClaimProjectFiles } from "./ports/project-files.ts";
import type { ClaimAssignment, ClaimRouting } from "./ports/routing.ts";
import type { ClaimStore } from "./ports/store.ts";

export interface ClaimedWork {
  readonly signal: Signal;
  /** Only those that this agent has to work on. */
  readonly tasks: readonly TaskDelivery[];
  /** Other agents can hold tasks of the same signal, so use this and not the one of the signal. */
  readonly claimId: string;
  /** Claims for project files that expired before this one. Their agents may have left changes. */
  readonly expired?: readonly {
    readonly claimId: string;
    readonly initiativeId: string;
  }[];
}

export interface HeldTask {
  readonly id: string;
  readonly held: boolean;
  /** Why the agent does not have it any more. */
  readonly reason?: string;
}

export interface SignalContextBundle {
  readonly targetSlug?: string;
  readonly targetTitle?: string;
  readonly targetSummary?: string;
  readonly targetHeadings?: readonly string[];
  readonly directUpstreams?: readonly string[];
  readonly directDownstreams?: readonly string[];
}

export class ClaimTasks {
  readonly #store: ClaimStore;
  readonly #host: ClaimHost;
  readonly #routing: ClaimRouting;
  readonly #files: ClaimProjectFiles;
  readonly #lifecycle: ClaimLifecycle;
  readonly #context: ClaimContext;
  readonly #senders: Senders;

  constructor(ports: {
    readonly senders: Senders;
    readonly store: ClaimStore;
    readonly host: ClaimHost;
    readonly routing: ClaimRouting;
    readonly files: ClaimProjectFiles;
    readonly lifecycle: ClaimLifecycle;
    readonly context: ClaimContext;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#routing = ports.routing;
    this.#files = ports.files;
    this.#lifecycle = ports.lifecycle;
    this.#context = ports.context;
    this.#senders = ports.senders;
  }

  /**
   * Claims everything an agent can do now in the next signal: tasks that are ready, and tasks
   * whose claim expired because the agent holding them went away.
   */
  async claimNext(
    target?: SignalTarget,
    claimForMs: number = DEFAULT_CLAIM_MS,
    onSkipped?: (initiativeId: string) => void,
    /** Who asks. Without it, it is an agent that can do everything and has no name. */
    by?: Claimant,
    /** Only these tasks, for an instance that waits for an answer. */
    only?: readonly string[],
    /** The id for this claim. Asked again with it, this returns the work that it claimed before. */
    claimId?: string,
  ): Promise<
    | (ClaimedWork & {
        readonly contextBundle?: SignalContextBundle;
        /** Work in other signals that waited for the same answer. */
        readonly together: readonly ClaimedWork[];
      })
    | null
  > {
    const before =
      claimId && by ? await this.#again(claimId, claimForMs, by.agent) : null;
    const claimed =
      before ??
      (await this.#claim(target, claimForMs, onSkipped, by, only, claimId));
    if (!claimed) return null;
    const work = await this.#prepare(claimed.work);
    const { together } = claimed;
    const contextBundle = await this.#host.inInitiative(
      work.signal.initiativeId,
      () => this.#buildWarmSignalContext(work.tasks[0]),
    );
    const playbookOf = await this.#host.actionOwners();
    const named = (each: ClaimedWork): ClaimedWork => ({
      ...each,
      tasks: each.tasks.map(playbookOf),
    });
    return {
      ...named(work),
      together: together.map(named),
      ...(contextBundle ? { contextBundle } : {}),
    };
  }

  async #buildWarmSignalContext(
    first: NewTask | undefined,
  ): Promise<SignalContextBundle | undefined> {
    if (!first) return undefined;
    const slug =
      first.target?.textSelection?.pageSlug ??
      (first.target?.kind === "page" ? first.target.id : undefined);
    if (!slug) return undefined;
    const snap = await this.#store.getSnapshot();
    const page = snap.pages.find((p) => p.slug === slug);
    if (!page) return undefined;
    const driftNode = snap.drift.nodes.find(
      (n) => n.id === pageArtifactId(page.slug),
    );
    return {
      targetSlug: page.slug,
      targetTitle: page.title,
      targetSummary: page.summary,
      targetHeadings: extractPageHeadings(page.body),
      directUpstreams: driftNode?.directUpstreams ?? [],
      directDownstreams: driftNode?.directDownstreams ?? [],
    };
  }

  /**
   * Claims all work of the next signal that has any. Work of an initiative whose Playbook is not
   * loaded stays where it is, because its result could not be saved.
   */
  async #claim(
    target: SignalTarget | undefined,
    claimForMs: number = DEFAULT_CLAIM_MS,
    onSkipped?: (initiativeId: string) => void,
    claimant?: Claimant,
    /** Only these tasks, for an instance that waits for an answer. */
    only?: readonly string[],
    claimId: string = makeId("clm"),
  ): Promise<{
    readonly work: ClaimedWork;
    readonly together: readonly ClaimedWork[];
  } | null> {
    if (await this.#store.areClaimsPaused()) return null;
    const by = await this.#routing.asSaved(claimant);
    // Listeners poll, so look before taking the write lock.
    const stored = await this.#store.listSignals();
    if (!(await this.#hasWork(stored, target, by))) return null;

    const claimed = await this.#store.runExclusive(async () => {
      // It can have begun while this waited for the lock.
      if (await this.#store.areClaimsPaused()) return null;
      const before = await this.#store.listSignals();
      const signals = await this.#lifecycle.refresh(before);
      const now = Date.now();
      const routing = await this.#routing.of(signals, now);
      const claim = {
        claimId,
        claimExpiresAt: new Date(now + claimForMs).toISOString(),
      };
      const take = async (
        idx: number,
        wanted: ReadonlySet<Task>,
      ): Promise<ClaimedWork> => {
        const signal = signals[idx] as Signal;
        const taken: TaskDelivery[] = [];
        const tasks: Task[] = [];
        const expired = expiredEdits(signals, now);
        for (const task of signal.tasks) {
          if (!wanted.has(task)) {
            tasks.push(task);
            continue;
          }
          const {
            answerPending: _answerPending,
            keepsPlace: _keepsPlace,
            agent: _agent,
            claimedBy: _claimedBy,
            instance: _instance,
            editsProjectFiles: _editsProjectFiles,
            leavesProjectFiles: _leavesProjectFiles,
            ...rest
          } = task;
          const assignment = await routing.assign(signal, task);
          const external = by && "external" in by ? by : undefined;
          const edits = by && !external && assignment.editsProjectFiles;
          const leaves =
            external &&
            !(await routing.editsAsExternal(signal, assignment, external));
          tasks.push({
            ...rest,
            ...claim,
            ...(by ? { agent: by.agent } : {}),
            ...(by?.actor ? { claimedBy: by.actor } : {}),
            ...(by && "instance" in by ? { instance: by.instance } : {}),
            ...(edits ? { editsProjectFiles: true } : {}),
            ...(leaves ? { leavesProjectFiles: true } : {}),
            status: "running",
          });
          taken.push(await this.#delivery(signal, task, assignment));
        }
        const next = withTasks(
          // Keep the time of the first claim, so that an abandoned one does not change the numbers.
          { ...signal, claimedAt: signal.claimedAt ?? nowIso() },
          tasks,
        );
        signals[idx] = next;
        return { signal: next, tasks: taken, claimId: claim.claimId, expired };
      };
      /** Ready work whose sender may not send any now. Nobody gets it. */
      const waiting = new Set<string>();
      const isAllowed = async ({ initiativeId }: Signal, task: Task) => {
        if (waiting.has(task.id)) return false;
        const may = await this.#senders.mayRun(task, initiativeId);
        // Without an answer it stays ready, and somebody asks again with the next claim.
        if (may === false) waiting.add(task.id);
        return may === true;
      };
      const saveWaiting = async () => {
        const next = signals.map((signal) => withWaiting(signal, waiting));
        if (next.some((s, i) => s !== before[i])) {
          await this.#store.saveSignals(next);
          return true;
        }
        return false;
      };
      /** The tasks of a signal that this agent gets now. */
      const choose = async (
        signal: Signal,
        waitsForAnswer?: (task: Task) => boolean,
      ): Promise<ReadonlySet<Task>> => {
        const chosen: Task[] = [];
        for (const task of signal.tasks) {
          if (only && !only.includes(task.id)) continue;
          if (waitsForAnswer && !waitsForAnswer(task)) continue;
          // Also if another agent would get it, because that one may never come.
          if (isUnchecked(signal, task, by) && !(await isAllowed(signal, task)))
            continue;
          if (!(await routing.mayTake(signal, task, by))) continue;
          if (!(await isAllowed(signal, task))) continue;
          chosen.push(task);
        }
        if (!by || "external" in by) return new Set(chosen);
        // A task with its own needs runs alone. Comments about one artifact or in one thread
        // stay together when they are sent together.
        const individual = new Set<Task>();
        const freshContextTasks = new Set<Task>();
        for (const task of chosen) {
          const assigned = await routing.assign(signal, task);
          if (assigned.needs) individual.add(task);
          if (assigned.freshContext) freshContextTasks.add(task);
        }
        const threadAt = (task: Task) => threadOf(task) ?? "";
        const allowed = chosen.filter(
          (t) => !by.notThreads?.includes(threadAt(t)),
        );
        const matchesAffinity = (t: Task): boolean => {
          const aff = by.affinity;
          if (!aff) return true;
          if (freshContextTasks.has(t)) return false;
          if (t.series !== aff.series) return false;
          const groupMatch =
            aff.contextGroup !== undefined &&
            t.contextGroup === aff.contextGroup;
          const depMatch =
            aff.afterOriginId !== undefined &&
            (t.dependsOn?.includes(aff.afterOriginId) ?? false);
          return groupMatch || depMatch;
        };
        const first = allowed.find(
          (t) =>
            (!by.threads || by.threads.includes(threadAt(t))) &&
            matchesAffinity(t),
        );
        if (!first) return new Set();
        if (individual.has(first)) return new Set([first]);
        const comments = allowed.filter((t) => !individual.has(t));
        // These wait for the same answer, so they continue together wherever they belong.
        if (only || waitsForAnswer) return new Set(comments);
        const artifact = artifactOf(first);
        return new Set(
          comments.filter(
            (t) =>
              t === first ||
              (artifact !== null && artifactOf(t) === artifact) ||
              (threadAt(t) !== "" && threadAt(t) === threadAt(first)),
          ),
        );
      };

      for (const [idx, signal] of signals.entries()) {
        if (target && signal.signalTarget !== target) continue;
        if (!signal.tasks.some((t) => isTaskClaimable(t, now))) continue;
        const chosen = await choose(signal);
        if (chosen.size === 0) continue;
        if (
          !(await this.#host.inInitiative(
            signal.initiativeId,
            this.#host.currentPlaybook,
          ))
        ) {
          onSkipped?.(signal.initiativeId);
          continue;
        }
        const answers = [...chosen].flatMap((t) =>
          t.answerPending ? awaitedRecords(t) : [],
        );
        const work = await take(idx, chosen);
        const together: ClaimedWork[] = [];
        for (const [other, s] of signals.entries()) {
          if (other === idx || s.initiativeId !== signal.initiativeId) continue;
          const sameAnswer = (t: Task) =>
            Boolean(t.answerPending) &&
            answers.some((ref) => isAwaitedBy(t, ref));
          const same = await choose(s, sameAnswer);
          if (same.size > 0) together.push(await take(other, same));
        }
        await saveWaiting();
        return { work, together };
      }
      if (await saveWaiting()) this.#host.notify("signal-updated");
      return null;
    });
    if (claimed) this.#host.notify("signal-updated");
    return claimed;
  }

  /** The work that this claim has already, for one who did not get the answer. */
  async #again(
    claimId: string,
    claimForMs: number,
    agent: string,
  ): Promise<{
    readonly work: ClaimedWork;
    readonly together: readonly ClaimedWork[];
  } | null> {
    const holds = (t: Task) =>
      t.status === "running" && t.claimId === claimId && t.agent === agent;
    const has = (signals: readonly Signal[]) =>
      signals.some((s) => s.tasks.some(holds));
    if (!has(await this.#store.listSignals())) return null;
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      if (!has(signals)) return null;
      extendClaim(signals, claimId, claimForMs);
      const routing = await this.#routing.of(signals);
      const works: ClaimedWork[] = [];
      for (const signal of signals) {
        const tasks: TaskDelivery[] = [];
        for (const task of signal.tasks.filter(holds)) {
          const assignment = await routing.assign(signal, task);
          tasks.push(await this.#delivery(signal, task, assignment));
        }
        if (tasks.length > 0) works.push({ signal, tasks, claimId });
      }
      await this.#store.saveSignals(signals);
      const [work, ...together] = works;
      return work ? { work, together } : null;
    });
  }

  /** What an agent is told about a task that it claims. */
  async #delivery(
    signal: Signal,
    task: Task,
    assignment: ClaimAssignment,
  ): Promise<TaskDelivery> {
    const answers = await this.#host.inInitiative(signal.initiativeId, () =>
      existingRecords(this.#store, awaitedRecords(task)),
    );
    const base = asNewTask(task);
    let message = base.message;
    const sel = task.target?.textSelection;
    if (
      task.target?.kind === "text-selection" &&
      sel?.pageSlug &&
      sel.savedAnchor === true
    ) {
      const pages = await this.#host.inInitiative(signal.initiativeId, () =>
        this.#store.listPages(),
      );
      const page = pages.find((p) => p.slug === sel.pageSlug);
      if (page && !findQuote(extractSavedPageText(page), sel)) {
        message = `${message}\n\nNote: The quoted text is no longer on the page (the quote is from an earlier version). Work out from the page as it is now whether this comment still applies, and ask the user if you cannot tell.`;
      }
    }
    const effectiveRole =
      assignment.needs?.role ??
      assignment.role ??
      assignment.agent ??
      undefined;
    return {
      id: task.id,
      ...base,
      message,
      ...delivered(answers),
      ...(effectiveRole ? { effectiveRole } : {}),
    };
  }

  /** A message for an instance is a task that this instance has from the start. */
  async startMessage(
    message: string,
    claimForMs: number,
    by: Pick<InstanceClaimant, "agent" | "instance" | "actor">,
  ): Promise<ClaimedWork> {
    await this.#host.assertWritable();
    return this.#store.runExclusive(async () => {
      if (await this.#store.areClaimsPaused()) {
        throw new Error(
          "Atelier is about to restart and takes no new work. Send the message again after that.",
        );
      }
      const id = makeId("sig");
      const claimId = makeId("clm");
      const now = nowIso();
      const task: NewTask = {
        action: MESSAGE_ACTION,
        message,
        chosenAgent: by.agent,
      };
      const signals = await this.#store.listSignals();
      const initiativeId = await this.#store.currentInitiativeId();
      const sending = await this.#senders.ofCall(signals, initiativeId);
      if (sending.waitsForSenderSince) {
        throw new Error("You may not send work here, so nothing was sent.");
      }
      const signal = withTasks(
        {
          id,
          signalTarget: "workspace",
          initiativeId,
          createdAt: now,
          claimedAt: now,
          tasks: [],
        },
        createTasks(id, [task], sending).map((created) => ({
          ...created,
          status: "running",
          claimId,
          claimExpiresAt: new Date(Date.now() + claimForMs).toISOString(),
          agent: by.agent,
          ...(by.actor ? { claimedBy: by.actor } : {}),
          instance: by.instance,
        })),
      );
      await this.#store.saveSignals([...signals, signal]);
      this.#host.notify("signal-updated");
      return {
        signal,
        claimId,
        tasks: signal.tasks.map((t) => ({ id: t.id, ...task })),
      };
    });
  }

  /**
   * Extends a claim on everything it still holds. This also works after it ran out, as long as no
   * other agent has the work. An agent can stand still for that long, for example while the
   * computer sleeps.
   */
  async renew(
    signalId: string,
    claimId: string,
    claimForMs: number = DEFAULT_CLAIM_MS,
  ): Promise<Signal> {
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      const signal = findSignal(signals, signalId);
      await this.#senders.checkHolder(signal, claimId);
      if (!holdsClaim(signal, claimId)) throw lostClaim(signal, claimId);
      extendClaim(signals, claimId, claimForMs);
      await this.#store.saveSignals(signals);
      this.#host.notify("signal-updated");
      return findSignal(signals, signalId);
    });
  }

  /** Whether an agent still has these tasks, and why not. */
  async held(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<readonly HeldTask[]> {
    const tasks = (await this.#store.listSignals()).flatMap((s) => s.tasks);
    return taskIds.map((id) => {
      const task = tasks.find((t) => t.id === id);
      const held = task?.status === "running" && task.claimId === claimId;
      return {
        id,
        held,
        ...(held
          ? {}
          : {
              reason:
                task?.status === "closed" && task.summary
                  ? task.summary
                  : "Another agent has this task now.",
            }),
      };
    });
  }

  /** Returns claimed work to the queue and invalidates the claim. */
  async release(signalId: string, claimId?: string): Promise<Signal> {
    const left = claimId ? await this.#files.leftFiles(claimId) : [];
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      const signal = await this.#findFor(signals, signalId, claimId);
      if (claimId) await this.#senders.checkHolder(signal, claimId);
      if (signal.status === "done") {
        throw new Error(`Signal "${signalId}" is already done`);
      }
      if (claimId !== undefined && !holdsClaim(signal, claimId)) {
        throw lostClaim(signal, claimId);
      }
      const released = withoutTheClaim(signal, claimId, left);
      signals[signals.indexOf(signal)] = released;
      await this.#store.saveSignals(signals);
      this.#host.notify("signal-updated");
      return released;
    });
  }

  /**
   * Returns the work of external agents whose key somebody ended, or whose owner has no access any
   * more. They cannot finish it, so nobody has to wait until the claim runs out.
   */
  async releaseFromEndedKeys(): Promise<void> {
    const signals = await this.#store.listSignals();
    for (const signal of signals) {
      const claims = new Set<string>();
      for (const { status, claimId, claimedBy, instance } of signal.tasks) {
        if (status !== "running" || !claimId || !claimedBy || instance)
          continue;
        if (await this.#senders.areTrusted([claimedBy])) continue;
        claims.add(claimId);
      }
      for (const claimId of claims) {
        const left = await this.#files.leftFiles(claimId);
        await this.#store.runExclusive(async () => {
          const now = [...(await this.#store.listSignals())];
          const held = now.find((s) => s.id === signal.id);
          // The agent can have given it back or finished it in the meantime.
          if (!held || !holdsClaim(held, claimId)) return;
          now[now.indexOf(held)] = withoutTheClaim(held, claimId, left);
          await this.#store.saveSignals(now);
          this.#host.notify("signal-updated");
        });
      }
    }
  }

  async #hasWork(
    signals: readonly Signal[],
    target: SignalTarget | undefined,
    by: Claimant | undefined,
  ): Promise<boolean> {
    const now = Date.now();
    const routing = await this.#routing.of(signals, now);
    for (const signal of signals) {
      if (target && signal.signalTarget !== target) continue;
      for (const task of signal.tasks) {
        if (await routing.mayTake(signal, task, by)) return true;
        if (
          isUnchecked(signal, task, by) &&
          !(await this.#senders.mayRun(task, signal.initiativeId))
        ) {
          return true;
        }
        // Nobody can start this, so somebody has to close it.
        if (await routing.unreachable(signal, task)) return true;
        if (task.status !== "waiting") continue;
        const continues = await this.#host
          .inInitiative(signal.initiativeId, () =>
            this.#lifecycle.canContinue(task),
          )
          .catch(() => false); // Its initiative is on another branch.
        if (continues) return true;
      }
    }
    return false;
  }

  /** Remembers where claimed work starts, and adds what the agent has to know about others. */
  async #prepare(claimed: ClaimedWork): Promise<ClaimedWork> {
    const { expired: _expired, ...work } = claimed;
    return this.#host.inInitiative(work.signal.initiativeId, async () => {
      const playbook = await this.#host.currentPlaybook();
      const kinds = new Set(
        playbook?.taskOrigins?.flatMap((h) =>
          h.overview || h.resultFields ? [h.kind] : [],
        ),
      );
      const kindOf = (task: TaskDelivery) => task.origin?.kind ?? "comment";
      const signals = await this.#store.listSignals();
      const routing = await this.#routing.of(signals);
      const earlierOf = ({ id }: TaskDelivery) => {
        const task = work.signal.tasks.find((t) => t.id === id);
        return task && earlierChanges(signals, work.signal, task);
      };
      const comments = work.tasks.some((t) => t.thread)
        ? await this.#senders.withoutUnsent(
            await this.#store.listComments(),
            work.signal.initiativeId,
          )
        : [];
      const sent = work.tasks.map((t) => t.origin?.id ?? "");
      const withThread = (task: TaskDelivery): TaskDelivery => {
        const { thread } = task;
        // Replies that were sent together share what came before.
        const isFirst =
          work.tasks.find((t) => t.thread?.id === thread?.id) === task;
        const earlier =
          thread && isFirst && threadText(comments, thread.id, sent);
        return earlier ? { ...task, thread: { ...thread, earlier } } : task;
      };
      const ids = work.tasks.map((t) => t.id);
      let edits = false;
      for (const task of work.signal.tasks) {
        if (!ids.includes(task.id)) continue;
        edits ||= (await routing.assign(work.signal, task)).editsProjectFiles;
      }
      const left = edits ? await this.#files.takeLeftFiles(claimed) : undefined;
      if (!edits && !work.tasks.some((t) => kinds.has(kindOf(t)))) {
        return {
          ...work,
          tasks: work.tasks.map((task) => {
            const context = earlierOf(task);
            const known = withThread(task);
            return context ? { ...known, context } : known;
          }),
        };
      }
      await this.#context.changes?.remember(
        work.claimId,
        await this.#store.currentInitiativeId(),
      );
      const records = await readRecords(this.#store);
      const pages = await this.#store.listPages();
      const tasks: TaskDelivery[] = [];
      for (const taken of work.tasks.map(withThread)) {
        const { origin } = taken;
        const handler = await this.#handler(origin);
        const needs = origin && handler?.needs?.(origin.id, records);
        const task: TaskDelivery = {
          ...taken,
          ...(needs?.dependencies.length
            ? { dependsOn: needs.dependencies.map((d) => d.id) }
            : {}),
          ...toldFields(handler, origin, records),
        };
        const origins = kinds.has(kindOf(task))
          ? await this.#context.overview(kindOf(task))
          : [];
        const own = origins.find((s) => s.id === origin?.id);
        const context = [
          origin && handler?.background?.(origin.id, { records, pages }),
          own && contextText(own, origins),
          earlierOf(task),
          tasks.length === 0 ? left : undefined,
        ]
          .filter(Boolean)
          .join("\n\n");
        tasks.push(context ? { ...task, context } : task);
      }
      return { ...work, tasks };
    });
  }

  /** Stops an agent whose work was withdrawn, or given to another one, between two saves. */
  async assertHeld(claimId: string): Promise<void> {
    const signals = await this.#store.listSignals();
    if (signals.some((s) => holdsClaim(s, claimId))) return;
    const task = signals
      .flatMap((s) => s.tasks)
      .find((t) => t.claimId === claimId);
    if (!task) {
      throw new Error("You have no task, so you can read but not change this.");
    }
    throw new Error(
      `You no longer have this task${task.status === "closed" && task.summary ? `. ${task.summary}` : "."} Nothing was saved. Stop here.`,
    );
  }

  /** What became of tasks that an agent holds. The user can withdraw them at any time. */
  async check(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<readonly HeldTask[]> {
    await this.#lifecycle.refreshStored();
    return this.#held(claimId, taskIds);
  }

  /** Whether an agent still has these tasks, and why not. */
  async #held(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<readonly HeldTask[]> {
    const tasks = (await this.#store.listSignals()).flatMap((s) => s.tasks);
    return taskIds.map((id) => {
      const task = tasks.find((t) => t.id === id);
      const held = task?.status === "running" && task.claimId === claimId;
      return {
        id,
        held,
        ...(held
          ? {}
          : {
              reason:
                task?.status === "closed" && task.summary
                  ? task.summary
                  : "Another agent has this task now.",
            }),
      };
    });
  }

  /** A claim proves who has the work. Without one, the signal has to be from this initiative. */
  async #findFor(
    signals: readonly Signal[],
    id: string,
    claimId: string | undefined,
  ): Promise<Signal> {
    return claimId === undefined
      ? findSignalOf(signals, id, await this.#store.currentInitiativeId())
      : findSignal(signals, id);
  }

  async #handler(origin: TaskOrigin | undefined) {
    const playbook = await this.#host.currentPlaybook();
    return playbook?.taskOrigins?.find((h) => h.kind === origin?.kind);
  }
}

/** Whether nobody knows yet if the sender of a task lost the right to send work. */
const isUnchecked = (
  signal: Signal,
  task: Task,
  by: Claimant | undefined,
): boolean =>
  signal.initiativeId === by?.initiativeId &&
  task.status === "ready" &&
  task.waitsForSenderSince === undefined;

/** Marks these tasks as waiting for somebody who may send them. */
function withWaiting(signal: Signal, ids: ReadonlySet<string>): Signal {
  const isNew = (t: Task) =>
    ids.has(t.id) && t.waitsForSenderSince === undefined;
  if (!signal.tasks.some(isNew)) return signal;
  const waitsForSenderSince = nowIso();
  return withTasks(
    signal,
    signal.tasks.map((t) => (isNew(t) ? { ...t, waitsForSenderSince } : t)),
  );
}

/** What the agent of a task is told about the result fields that it has to report. */
function toldFields(
  handler: TaskOriginHandler | undefined,
  origin: TaskOrigin | undefined,
  records: CollectionRecordsMap,
): Pick<TaskDelivery, "resultFields"> {
  const told = origin
    ? (handler?.resultFields ?? []).flatMap((field) => {
        const text = field.tell(origin.id, records);
        return text ? [[field.name, text] as const] : [];
      })
    : [];
  return told.length > 0 ? { resultFields: Object.fromEntries(told) } : {};
}

/** Offers the tasks of a claim again. Without a claim, those of all external agents. */
const withoutTheClaim = (
  signal: Signal,
  claimId: string | undefined,
  left: Parameters<typeof withoutClaim>[1],
): Signal =>
  withTasks(
    signal,
    signal.tasks.map((task): Task => {
      if (task.status !== "running") return task;
      if (claimId === undefined ? task.instance : task.claimId !== claimId) {
        return task;
      }
      const ready = withoutClaim(task, left);
      return isLostMessage(ready) ? closeTask(ready, INSTANCE_GONE) : ready;
    }),
  );

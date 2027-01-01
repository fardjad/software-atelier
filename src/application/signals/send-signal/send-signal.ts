/** Sends work to agents, sends it again, chooses who gets it, and withdraws it. */
import {
  asNewTask,
  findRoleId,
  isTaskClaimable,
  type NewTask,
  type Signal,
  type SignalTarget,
  type Task,
  type TaskOrigin,
  withTasks,
} from "../../../model/index.ts";
import { readRecords } from "../records.ts";
import type { Senders } from "../senders.ts";
import {
  chooseAgent,
  findSignal,
  findSignalOf,
  isRequested,
  newSignal,
  nowIso,
  withoutClaim,
  workIn,
} from "../signal-rules.ts";
import { threadFor } from "../threads.ts";
import type { SendAgents } from "./ports/agents.ts";
import type { SendHost } from "./ports/host.ts";
import type { SendLifecycle } from "./ports/lifecycle.ts";
import type { SendQueue } from "./ports/queue.ts";
import type { SendStore } from "./ports/store.ts";

const CANCELLED = "You cancelled this.";

export class SendSignal {
  readonly #store: SendStore;
  readonly #host: SendHost;
  readonly #lifecycle: SendLifecycle;
  readonly #agents: SendAgents;
  readonly #queue: SendQueue;
  readonly #senders: Senders;

  constructor(ports: {
    readonly senders: Senders;
    readonly store: SendStore;
    readonly host: SendHost;
    readonly lifecycle: SendLifecycle;
    readonly agents: SendAgents;
    readonly queue: SendQueue;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#lifecycle = ports.lifecycle;
    this.#agents = ports.agents;
    this.#queue = ports.queue;
    this.#senders = ports.senders;
  }

  /** Sends tasks to the agents. */
  send(input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  }): Promise<Signal> {
    return this.#host.change(() => this.emit(input));
  }

  /**
   * The same within a change that is running. The work is from whoever asks. With `follows`, it is
   * from whoever sent the task of that origin, if the caller has it.
   */
  async emit(
    input: {
      readonly signalTarget?: SignalTarget;
      readonly tasks: readonly NewTask[];
    },
    follows?: TaskOrigin,
  ): Promise<Signal> {
    const { roles } = await this.#host.roles();
    const signals = await this.#store.listSignals();
    const initiativeId = await this.#store.currentInitiativeId();
    const sending = await (follows
      ? this.#senders.following(follows, signals, initiativeId)
      : this.#senders.ofCall(signals, initiativeId));
    const tasks: NewTask[] = [];
    for (const task of input.tasks) {
      const { chosenAgent: name } = task;
      const chosenAgent =
        name &&
        // The code of an extension can use the short names of roles.
        (findRoleId(roles, name) ??
          (await this.#agents.findAgent(name, sending)));
      tasks.push(chosenAgent ? { ...task, chosenAgent } : task);
    }
    const signal = newSignal({ ...input, tasks }, initiativeId, sending);
    await this.#store.saveSignals([...signals, signal]);
    this.#host.notify("signal-emitted", `Sent ${workIn(signal.tasks)}`);
    return signal;
  }

  /** Sends one task, unless its origin already has an unfinished task. */
  async emitOnce(task: NewTask, follows?: TaskOrigin): Promise<boolean> {
    const input = { tasks: [task] };
    const signal = newSignal(input, await this.#store.currentInitiativeId());
    if (isRequested(await this.#store.listSignals(), signal)) return false;
    await this.emit(input, follows);
    return true;
  }

  /**
   * Sends work that waits because its sender may not send any. It is from whoever does this then,
   * and from nobody else.
   */
  async sendWaiting(
    signalId: string,
    taskIds: readonly string[],
  ): Promise<Signal> {
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      const initiativeId = await this.#store.currentInitiativeId();
      const signal = findSignalOf(signals, signalId, initiativeId);
      const waits = (t: Task) =>
        taskIds.includes(t.id) &&
        t.status === "ready" &&
        t.waitsForSenderSince !== undefined;
      if (!signal.tasks.some(waits)) {
        throw new Error("This does not wait for somebody to send it any more.");
      }
      const sending = await this.#senders.ofCall(signals, initiativeId);
      const sent = withTasks(
        signal,
        signal.tasks.map((task) => {
          if (!waits(task)) return task;
          const {
            sender: _sender,
            beforeLogin: _beforeLogin,
            waitsForSenderSince: _since,
            ...rest
          } = task;
          return { ...rest, ...sending };
        }),
      );
      signals[signals.indexOf(signal)] = sent;
      await this.#store.saveSignals(signals);
      const own = signal.tasks.filter(waits);
      this.#host.notify("signal-updated", `Sent ${workIn(own)} again`);
      return sent;
    });
  }

  /**
   * Withdraws work that no agent has started, or one task of it. The user can send it again
   * later.
   */
  async cancel(signalId: string, taskId?: string): Promise<Signal> {
    return this.#store.runExclusive(async () => {
      const signals = await this.#lifecycle.refresh(
        await this.#store.listSignals(),
      );
      const signal = findSignalOf(
        signals,
        signalId,
        await this.#store.currentInitiativeId(),
      );
      const ready = signal.tasks.filter(
        (t) => t.status === "ready" && (!taskId || t.id === taskId),
      );
      if (ready.length === 0 || (!taskId && signal.status !== "ready")) {
        throw new Error(
          "An agent already started on this, or it is finished. Nothing was cancelled.",
        );
      }
      await this.#lifecycle.settle(signals, signal, ready, {
        kind: "skipped",
        summary: CANCELLED,
        at: nowIso(),
      });
      await this.#lifecycle.afterChanges(signals);
      await this.#store.saveSignals(signals);
      this.#host.notify("signal-updated", `Withdrew ${workIn(ready)}`);
      return findSignal(signals, signalId);
    });
  }

  /**
   * Gives a task that nobody works on to another agent. An empty `agent` means Auto. If a claim on
   * it ran out, the earlier agent cannot renew it any more, but it can keep its other tasks.
   */
  async chooseTaskAgent(
    signalId: string,
    taskId: string,
    agent: string,
  ): Promise<Signal> {
    const lost = (await this.#store.listSignals())
      .flatMap((s) => s.tasks)
      .find((t) => t.id === taskId && t.status === "running")?.claimId;
    const left = lost ? await this.#agents.leftFiles(lost) : [];
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      const signal = findSignalOf(
        signals,
        signalId,
        await this.#store.currentInitiativeId(),
      );
      const task = signal.tasks.find((t) => t.id === taskId);
      if (!task || !isTaskClaimable(task, Date.now())) {
        throw new Error(
          "An agent already started this, or it is finished, so you cannot choose another one.",
        );
      }
      if ((await this.#agents.of(signals)).askerOf(signal, task)) {
        throw new Error(
          "The agent that asked gets the answer, because it knows what it is for.",
        );
      }
      if (agent) await this.#agents.checkChoice(agent, task);
      const changed = withTasks(
        signal,
        signal.tasks.map((t) =>
          t === task
            ? chooseAgent(
                t.status === "running"
                  ? withoutClaim(t, t.claimId === lost ? left : [])
                  : t,
                agent,
              )
            : t,
        ),
      );
      signals[signals.indexOf(signal)] = changed;
      await this.#store.saveSignals(signals);
      await this.#host.inInitiative(signal.initiativeId, async () => {
        if (task.origin?.kind !== "comment") {
          await this.#lifecycle.saveChoice(task.origin, agent || undefined);
          return;
        }
        const comment = await this.#store.getComment(task.origin.id);
        if (!comment) return;
        const { agent: _before, ...rest } = comment;
        await this.#store.saveComment(agent ? { ...rest, agent } : rest);
      });
      this.#host.notify("signal-updated");
      return changed;
    });
  }

  /**
   * Offers failed or skipped work to an agent again. The old result stays in the history. An empty
   * `agent` means Auto, and without one the earlier choice stays.
   */
  async sendAgain(
    signalId: string,
    taskIds?: readonly string[],
    agent?: string,
  ): Promise<Signal> {
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      const signal = findSignalOf(
        signals,
        signalId,
        await this.#store.currentInitiativeId(),
      );
      const again = signal.tasks.filter(
        (t) =>
          (t.status === "failed" || t.skipped) &&
          !t.sentAgainAs &&
          (!taskIds || taskIds.includes(t.id)),
      );
      if (again.length === 0) {
        throw new Error("There is no failed or skipped work to send again.");
      }
      return this.#host.inInitiative(signal.initiativeId, async () => {
        await this.#host.assertWritable();
        const sent: Task[] = [];
        let missing: string | undefined;
        for (const task of again) {
          if (await this.#lifecycle.withdrawnReason(task.origin)) continue;
          if (task.origin) {
            const busy = await this.#queue.unfinishedOrigins(task.origin.kind);
            if (busy.includes(task.origin.id)) continue;
            const needs = (await this.#handler(task.origin))?.needs?.(
              task.origin.id,
              await readRecords(this.#store),
            );
            const first = needs?.dependencies.find(
              (d) =>
                !d.done &&
                !busy.includes(d.id) &&
                !again.some((t) => t.origin?.id === d.id),
            );
            if (first) {
              missing ??= first.title;
              continue;
            }
          }
          sent.push(task);
        }
        if (sent.length === 0) {
          if (missing) {
            throw new Error(
              `This needs "${missing}" first, which is not done.`,
            );
          }
          throw new Error(
            "This work is no longer wanted, or an agent already has it again.",
          );
        }
        const next = await this.emit({
          signalTarget: signal.signalTarget,
          tasks: sent.map((t) => chooseAgent(asNewTask(t), agent)),
        });
        await this.#lifecycle.save(async () => {
          for (const task of sent) {
            await this.#lifecycle.saveToOrigin(task.origin, {
              kind: "ready",
              at: nowIso(),
            });
            if (task.origin?.kind !== "comment") continue;
            const comment = await this.#store.getComment(task.origin.id);
            if (comment) {
              await this.#store.saveComment({ ...comment, signalId: next.id });
            }
          }
        });
        const latest = [...(await this.#store.listSignals())];
        const idx = latest.findIndex((s) => s.id === signalId);
        latest[idx] = withTasks(
          signal,
          signal.tasks.map((t) =>
            sent.includes(t) ? { ...t, sentAgainAs: next.id } : t,
          ),
        );
        await this.#store.saveSignals(latest);
        return next;
      });
    });
  }

  /** Sends one comment again, also if its earlier task is only known on another computer. */
  async sendCommentAgain(commentId: string, agent?: string): Promise<Signal> {
    return this.#host.change(async () => {
      const comment = await this.#store.getComment(commentId);
      if (!comment) throw new Error(`Comment "${commentId}" not found`);
      const busy = await this.#queue.unfinishedOrigins("comment");
      if (!comment.unfinished || busy.includes(commentId)) {
        throw new Error("An agent can still finish this comment.");
      }
      const initiativeId = await this.#store.currentInitiativeId();
      for (const signal of await this.#store.listSignals()) {
        if (signal.initiativeId !== initiativeId) continue;
        const task = signal.tasks.find(
          (t) =>
            t.origin?.kind === "comment" &&
            t.origin.id === commentId &&
            (t.status === "failed" || t.skipped) &&
            !t.sentAgainAs,
        );
        if (task) return this.sendAgain(signal.id, [task.id], agent);
      }
      const { unfinished: _unfinished, ...open } = comment;
      const signal = await this.emit({
        signalTarget: comment.context?.selfDev ? "self-dev" : "workspace",
        tasks: [
          chooseAgent(
            {
              action: "comment",
              phase: comment.phase,
              target: comment.target,
              message: comment.body,
              ...(comment.agent ? { chosenAgent: comment.agent } : {}),
              ...threadFor(await this.#store.listComments(), comment),
              origin: { kind: "comment", id: commentId },
            },
            agent,
          ),
        ],
      });
      await this.#store.saveComment({
        ...open,
        status: "sent",
        signalId: signal.id,
      });
      return signal;
    });
  }

  async #handler(origin: TaskOrigin) {
    const playbook = await this.#host.currentPlaybook();
    return playbook?.taskOrigins?.find((h) => h.kind === origin.kind);
  }
}

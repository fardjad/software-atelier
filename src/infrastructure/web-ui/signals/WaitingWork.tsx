import { UserRoundX } from "lucide-react";
import { isTaskFinal, type Signal, type Task } from "../../../model/index.ts";
import { describeActor } from "../access/actor-names.ts";
import { mayDo } from "../access/may-do.ts";
import { useTask } from "../access/use-task.tsx";
import { type ClientSnapshot, cancelSignal, sendWaitingTasks } from "../api.ts";

/** Whether no agent gets a task until somebody who may send it does. */
export const waitsForSender = (task: Task): boolean =>
  task.waitsForSenderSince !== undefined && !isTaskFinal(task);

/** Whether nothing in it can go on until then. */
export const onlyWaitsForSender = ({ status, tasks }: Signal): boolean =>
  status === "ready" &&
  tasks.some(waitsForSender) &&
  tasks.every((task) => isTaskFinal(task) || waitsForSender(task));

/** The work whose sender may not send it any more, with who that is. */
export function WaitingWork({
  snapshot,
  onChanged,
}: {
  readonly snapshot: ClientSnapshot;
  readonly onChanged: () => void;
}) {
  const waiting = snapshot.signals.flatMap((signal) =>
    signal.tasks
      .filter(waitsForSender)
      .map((task) => ({ signalId: signal.id, task })),
  );
  if (waiting.length === 0) return null;
  return (
    <details
      data-atelier-component="waiting-work"
      className="shrink-0 border-b px-5 py-2 text-xs"
      style={{
        backgroundColor: "var(--warn-subtle)",
        borderColor: "var(--warn-border)",
      }}
    >
      <summary
        className="cursor-pointer font-semibold"
        style={{ color: "var(--warn-text)" }}
      >
        <UserRoundX className="mr-1.5 inline h-3.5 w-3.5" />
        {waiting.length === 1
          ? "1 task waits for somebody who may send it"
          : `${waiting.length} tasks wait for somebody who may send them`}
      </summary>
      <p className="at-text-support mt-1.5">
        No agent gets these, because their sender may not send work here now.{" "}
        {mayDo("send-work")
          ? "Read each one before you send it. It is then from you."
          : "Somebody who may send work can send or cancel them."}
      </p>
      <ul className="at-surface mt-2 max-h-64 divide-y divide-[var(--border-subtle)] overflow-auto border">
        {waiting.map(({ signalId, task }) => (
          <WaitingTask
            key={task.id}
            signalId={signalId}
            task={task}
            keyNames={snapshot.unsent?.keyNames}
            onChanged={onChanged}
          />
        ))}
      </ul>
    </details>
  );
}

function WaitingTask({
  signalId,
  task,
  keyNames,
  onChanged,
}: {
  readonly signalId: string;
  readonly task: Task;
  readonly keyNames: Readonly<Record<string, string>> | undefined;
  readonly onChanged: () => void;
}) {
  const { busy, problem, run } = useTask();
  const act = (change: () => Promise<void>) =>
    run(async () => {
      await change();
      onChanged();
    });
  const sender = (task.sender ?? [])
    .map((actor) => describeActor(actor, keyNames))
    .join(", for ");
  return (
    <li className="flex flex-wrap items-start gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 basis-60">
        <p className="max-h-32 overflow-auto break-words whitespace-pre-wrap">
          {task.message}
        </p>
        <p className="at-text-muted mt-0.5">
          {sender ? `Sent by ${sender}` : "Nobody knows who sent this"}
          {task.target?.label && ` · ${task.target.label}`}
        </p>
        {problem}
      </div>
      {mayDo("send-work") && (
        <div className="flex shrink-0 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => act(() => cancelSignal(signalId, task.id))}
            className="at-btn-secondary px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => act(() => sendWaitingTasks(signalId, [task.id]))}
            className="at-btn-primary px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40"
          >
            Send
          </button>
        </div>
      )}
    </li>
  );
}

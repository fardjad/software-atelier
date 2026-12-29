/** Tells an agent what happened to its page or record since the user asked for the change. */
import { isTaskFinal, type Signal, type Task } from "../../../model/index.ts";
import { artifactOf, nameOf, touches } from "../tasks.ts";
import { threadOf } from "../threads.ts";

const MAX_LISTED = 5;
const MAX_LENGTH = 300;

const cut = (text: string) =>
  text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text;

/**
 * What others changed after this was sent, and what an earlier attempt changed before it was
 * stopped. The agent cannot see either from the task itself.
 */
export function earlierChanges(
  signals: readonly Signal[],
  signal: Signal,
  own: Task,
): string | undefined {
  const artifact = artifactOf(own);
  if (!artifact) return undefined;

  const found: Task[] = [];
  for (const other of signals) {
    if (other.initiativeId !== signal.initiativeId) continue;
    for (const task of other.tasks) {
      if (task.id === own.id || !isTaskFinal(task)) continue;
      // Nobody started it, so nothing happened.
      if (!task.claimId) continue;
      // The agent gets its own thread as a whole.
      const thread = threadOf(task);
      if (thread && thread === threadOf(own)) continue;
      if (touches(artifact, task)) found.push(task);
    }
  }
  const at = (task: Task) => task.finishedAt ?? "";
  found.sort((a, b) => at(a).localeCompare(at(b)));
  const lastDone = found.findLastIndex((t) => t.status === "done");
  const relevant = found.filter(
    (t, i) =>
      at(t) >= signal.createdAt || (i > lastDone && t.changed !== undefined),
  );
  if (relevant.length === 0) return undefined;
  return [
    "Others worked on the same page or record since this was sent, or stopped halfway:",
    ...relevant.slice(-MAX_LISTED).map((task) => {
      const changed = task.changed?.length
        ? ` It changed ${task.changed.join(", ")}.`
        : "";
      const result = task.status === "done" ? "Done" : "Not finished";
      return `- "${cut(task.message || nameOf(task))}" ${result}: ${cut(task.summary ?? "no summary")}${changed}`;
    }),
    "Read what is there now. Keep these changes, but correct pages that an unfinished task changed if they are wrong by now. If this task asks for the opposite of a finished one, ask the user which one counts before you change it.",
  ].join("\n");
}

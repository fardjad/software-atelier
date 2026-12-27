/** Tells an agent what happened to its page or record since the user asked for the change. */
import { isTaskFinal, type Signal, type Task } from "../model/index.ts";
import { threadOfItem } from "./conversation.ts";
import { artifactOf, nameOf, touches } from "./task-routing.ts";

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
  index: number,
): string | undefined {
  const own = signal.tasks?.[index];
  const artifact = artifactOf(signal.items[index]);
  if (!own || !artifact) return undefined;

  const found: { task: Task; name: string; text: string }[] = [];
  for (const other of signals) {
    if (other.initiativeId !== signal.initiativeId) continue;
    for (const [i, task] of (other.tasks ?? []).entries()) {
      const item = other.items[i];
      if (task.id === own.id || !item || !isTaskFinal(task)) continue;
      // Nobody started it, so nothing happened.
      if (!task.claimId) continue;
      // The agent gets its own thread as a whole.
      if (threadOfItem(item) === threadOfItem(signal.items[index])) {
        if (threadOfItem(item)) continue;
      }
      if (touches(artifact, item, task)) {
        found.push({ task, name: nameOf(item), text: item.message });
      }
    }
  }
  const at = ({ task }: { readonly task: Task }) => task.finishedAt ?? "";
  found.sort((a, b) => at(a).localeCompare(at(b)));
  const lastDone = found.findLastIndex((f) => f.task.status === "done");
  const relevant = found.filter(
    (f, i) =>
      at(f) >= signal.createdAt ||
      (i > lastDone && f.task.changed !== undefined),
  );
  if (relevant.length === 0) return undefined;
  return [
    "Others worked on the same page or record since this was sent, or stopped halfway:",
    ...relevant.slice(-MAX_LISTED).map(({ task, name, text }) => {
      const changed = task.changed?.length
        ? ` It changed ${task.changed.join(", ")}.`
        : "";
      const result = task.status === "done" ? "Done" : "Not finished";
      return `- "${cut(text || name)}" ${result}: ${cut(task.summary ?? "no summary")}${changed}`;
    }),
    "Read what is there now. Keep these changes, but correct pages that an unfinished task changed if they are wrong by now. If this task asks for the opposite of a finished one, ask the user which one counts before you change it.",
  ].join("\n");
}

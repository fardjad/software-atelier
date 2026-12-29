/** What a task is about and what it is called. */
import type { NewTask, Task } from "../../model/index.ts";

const MAX_TITLE = 100;

export const nameOf = ({ target, message }: NewTask): string =>
  target?.label ?? message.split("\n")[0]?.slice(0, 60) ?? "a task";

const SCREEN_TARGETS: ReadonlySet<string> = new Set([
  "section",
  "view",
  "ui-element",
  "screen-region",
  "text-selection",
]);

/** The page or record that a task is about, if that is known before it starts. */
export function artifactOf({ action, target }: NewTask): string | null {
  // A Self-Dev comment is about the screen and not about the page on it.
  if (!target || action === "self-dev-edit") return null;
  const page =
    target.textSelection?.pageSlug ?? (target.kind === "page" && target.id);
  if (page) return `page:${page}`;
  // A contributed target can name its enclosing artifact just like a screen target.
  return (
    target.artifactId ??
    (SCREEN_TARGETS.has(target.kind) ? null : `${target.kind}:${target.id}`)
  );
}

/** Whether a task is about this page or record, or changed it along the way. */
export function touches(artifact: string, task: Task): boolean {
  if (artifactOf(task) === artifact) return true;
  if (artifact.startsWith("page:") || artifact.startsWith("record:")) {
    return task.changed?.includes(artifact) ?? false;
  }
  // Legacy contributed targets may name a record by id alone.
  const id = artifact.slice(artifact.indexOf(":"));
  return (
    task.changed?.some((c) => c.startsWith("record:") && c.endsWith(id)) ??
    false
  );
}

/** A short title for a task, and where it comes from. */
export function describeTask(task: NewTask): {
  readonly title: string;
  readonly origin: string;
} {
  const kind = task.origin?.kind ?? task.action;
  const label = task.target?.label;
  const text = task.message.trim().split("\n")[0] ?? "";
  // The target of a comment is what it is about, and not what somebody wants.
  const isComment = kind === "comment";
  const title = (isComment ? text : label) || text || kind;
  return {
    title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE)}…` : title,
    origin: `${kind.replaceAll("-", " ")}${isComment && label ? ` on ${label}` : ""}`,
  };
}

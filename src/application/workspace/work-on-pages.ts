import {
  isTaskFinal,
  type Page,
  type Signal,
  type Task,
} from "../../model/index.ts";

export const openTasksOf = (signals: readonly Signal[]): readonly Task[] =>
  signals.flatMap((s) => s.tasks).filter((t) => !isTaskFinal(t));

/** Throws if an agent works on one of the pages, which would then be gone. */
export function checkNobodyWorksOn(
  pages: readonly Pick<Page, "slug">[],
  openTasks: readonly Task[],
): void {
  const busy = openTasks.find(
    ({ target }) =>
      target?.kind === "page" && pages.some((p) => p.slug === target.id),
  );
  if (!busy) return;
  throw new Error(
    `An agent works on the page "${busy.target?.id}", or is about to. Wait until the task ${busy.id} is done, or withdraw it. Nothing was changed.`,
  );
}

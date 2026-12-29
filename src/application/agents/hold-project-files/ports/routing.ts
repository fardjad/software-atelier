import type { Signal, Task, TaskNeeds } from "../../../../model/index.ts";

/** Whether another agent has the project files. */
export interface ProjectFilesRouting {
  of(signals: readonly Signal[]): Promise<{
    holdup(
      signal: Signal,
      task: Task,
      assignment: {
        readonly agent: string | null;
        readonly active: boolean;
        readonly editsProjectFiles: boolean;
        readonly freshContext: boolean;
        readonly role: string | null;
        readonly needs: TaskNeeds | null;
      },
      by: { readonly instance?: string | undefined },
    ): Promise<{ readonly kind: string; readonly reason: string } | null>;
  }>;
}

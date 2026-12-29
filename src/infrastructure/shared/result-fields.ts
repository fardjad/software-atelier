import type { PlaybookBundle, ResultField } from "../../model/index.ts";

/** The result fields of the task origins of these Playbooks, one for each name. */
export function resultFieldsOf(
  playbooks: readonly PlaybookBundle[],
): readonly ResultField[] {
  const fields = playbooks
    .flatMap((playbook) => playbook.taskOrigins ?? [])
    .flatMap((origin) => origin.resultFields ?? []);
  return [...new Map(fields.map((f) => [f.name, f])).values()];
}

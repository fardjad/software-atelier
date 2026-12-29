import type { FinishInput } from "../../application/signals/index.ts";
import type { PlaybookBundle, ResultField } from "../../model/index.ts";
import { OPTIONS, type Values } from "./options.ts";

export type ResultOption = NonNullable<ResultField["option"]>;

/** The options that can appear on the command line, one per flag. */
export function resultOptionsOf(
  playbooks: readonly PlaybookBundle[],
): readonly ResultOption[] {
  const options = new Map<string, ResultOption>();
  for (const playbook of playbooks) {
    for (const origin of playbook.taskOrigins ?? []) {
      for (const { option } of origin.resultFields ?? []) {
        if (option) options.set(option.name, option);
      }
    }
  }
  return [...options.values()];
}

/** Reads each reported flag using the options declared by the task's origin. */
export function resultFieldsIn(
  values: Values,
): Pick<FinishInput, "resultFields"> {
  // The parser registers every result option as a repeatable string.
  const given = Object.entries(values).filter(
    ([name]) => !Object.hasOwn(OPTIONS.options, name),
  ) as [string, readonly string[]][];
  if (given.length === 0) return {};
  return {
    resultFields: (fields) =>
      Object.fromEntries(
        given.map(([name, reported]) => {
          const field = fields.find(({ option }) => option?.name === name);
          if (!field?.option) {
            throw new Error(
              `The task takes no --${name}. Nothing was changed.`,
            );
          }
          return [field.name, field.option.parse(reported)];
        }),
      ),
  };
}

import type {
  OperationResult,
  OperationState,
} from "../../../../model/index.ts";
import { type Tests, testsSchema } from "../../model/tests/index.ts";

/** All tests are in one record. */
export function savedTests(state: OperationState): {
  readonly tests: Tests;
  /** What a change of it needs. */
  readonly edit: (tests: Tests) => {
    readonly records: [
      { collection: string; id: string; revision?: string; data: Tests },
    ];
  };
} {
  const record = state.records.tests?.[0];
  return {
    tests: testsSchema.parse(record?.data ?? {}),
    edit: (data) => ({
      records: [
        {
          collection: "tests",
          id: "default",
          ...(record?.revision ? { revision: record.revision } : {}),
          data,
        },
      ],
    }),
  };
}

export const resultOf = (
  { conflicts }: Pick<OperationResult, "conflicts">,
  data: Readonly<Record<string, unknown>>,
): OperationResult => ({
  checked: [],
  conflicts,
  ...(conflicts.length === 0 ? { data } : {}),
});

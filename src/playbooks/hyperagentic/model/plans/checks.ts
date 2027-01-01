import { z } from "zod";
import type {
  CollectionRecordsMap,
  ResultField,
} from "../../../../model/index.ts";
import type { CheckResult, ExecutablePlan } from "./schemas.ts";

/**
 * The checks of a plan step, as a result field of its tasks. An agent reports what came of each by
 * its number, from 1. A step is only done if each check has a result and none failed.
 */

const CHECK_LABELS = {
  passed: "Passed",
  failed: "Failed",
  "not-run": "Not run",
} satisfies Record<CheckResult["result"], string>;

const reportSchema = z.array(
  z.object({
    number: z.number().int(),
    result: z.enum(["passed", "failed", "not-run"]),
    note: z.string().exactOptional(),
  }),
);

/** What has to be true when the step is done. */
const checksOf = (
  stepId: string,
  records: CollectionRecordsMap,
): readonly string[] => {
  const plan = records.plan?.[0]?.data as unknown as ExecutablePlan | undefined;
  return plan?.steps.find((s) => s.id === stepId)?.acceptance ?? [];
};

/** Reads the value of `--check`, such as `2=failed: the total is wrong`. */
function parseCheck(value: string) {
  const [, number, result, note] =
    /^(\d+)=(passed|failed|not-run)(?::\s*(.+))?$/s.exec(value) ?? [];
  if (!number) {
    throw new Error(
      `"${value}" is not the result of a check. Use for example 1=passed, or "2=failed: the total is wrong".`,
    );
  }
  return {
    number: Number(number),
    result: result as CheckResult["result"],
    ...(note ? { note } : {}),
  };
}

export const checksField: ResultField = {
  name: "checks",
  schema: {
    type: "array",
    items: {
      type: "object",
      properties: {
        number: { type: "integer", minimum: 1 },
        result: { type: "string", enum: ["passed", "failed", "not-run"] },
        note: { type: "string", description: "Why it did not pass or run" },
      },
      required: ["number", "result"],
      additionalProperties: false,
    },
    description:
      "What came of each check that the task lists. A task is only `done` if each has a result and none failed",
  },

  tell: (stepId, records) => {
    const checks = checksOf(stepId, records);
    if (checks.length === 0) return null;
    return `### Checks\n\nThis has to be true when the task is done. Check each one before you finish, fix what fails, and report each result with its number. If you have no shell, ask the researcher to run them. Report a check that you could not run as not-run with the reason, never as passed.\n${checks.map((check, i) => `${i + 1}. ${check}`).join("\n")}`;
  },

  accept: ({ originId, records, result, reported, taskCount }) => {
    const wanted = checksOf(originId, records);
    const checks = reportSchema.parse(reported ?? []);
    if (
      wanted.length > 0 &&
      result !== "waiting" &&
      taskCount > 1 &&
      (checks.length > 0 || result === "done")
    ) {
      throw new Error(
        "Finish tasks with checks one by one, because the numbers of the checks belong to one task. Nothing was changed.",
      );
    }
    const unknown = checks.find(
      (c) => c.number < 1 || c.number > wanted.length,
    );
    if (unknown) {
      throw new Error(
        `The task has no check ${unknown.number}. Nothing was changed.`,
      );
    }
    // Nobody tried a skipped task, so nothing is known about its checks.
    if (wanted.length === 0 || result === "waiting" || result === "skipped") {
      return undefined;
    }
    const found = wanted.map((check, i): CheckResult => {
      const own = checks.findLast((c) => c.number === i + 1);
      return {
        check,
        result: own?.result ?? "not-run",
        ...(own?.note ? { note: own.note } : {}),
      };
    });
    const failed = found.find((c) => c.result === "failed");
    if (failed && result === "done") {
      throw new Error(
        `This check failed: ${failed.check}. So the task is not done. Fix it and check again, or finish the task as failed. Nothing was changed.`,
      );
    }
    const missing = wanted.flatMap((check, i) =>
      checks.some((c) => c.number === i + 1) ? [] : [`${i + 1}. ${check}`],
    );
    if (missing.length > 0 && result === "done") {
      throw new Error(
        `These checks have no result:\n${missing.join("\n")}\nCheck each one, and report it with its number as passed, or as not-run with the reason. Nothing was changed.`,
      );
    }
    return found;
  },

  show: (value) =>
    (value as readonly CheckResult[]).map(
      ({ check, result, note }) =>
        `${CHECK_LABELS[result]}: ${check}${note ? ` (${note})` : ""}`,
    ),

  option: {
    name: "check",
    value: "<number>=passed|failed|not-run[: <note>]",
    help: "the result of one of the `checks` of the task. A task is only done if each has one.",
    parse: (values) => values.map(parseCheck),
  },
};

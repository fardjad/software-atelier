import type { PlaybookViewsSpec } from "../../../../../client.ts";
import { CHECK_MEASURES_ACTION } from "../../../model/plans/index.ts";
import { UPDATE_TESTS_ACTION } from "../../../model/tests/index.ts";

export const formatSignalLabel: NonNullable<
  PlaybookViewsSpec["formatSignalLabel"]
> = (sig) => {
  // Name what is being worked on now, not what is already finished.
  const first = sig.tasks.find((t) => t.status === "running") ?? sig.tasks[0];
  if (!first) return null;
  const targetLabel = first.target?.label ? ` · ${first.target.label}` : "";
  switch (first.action) {
    case "grill":
      return `Grilling${targetLabel}`;
    case "fetch-source":
      return `Reading a source${targetLabel}`;
    case "answer-question":
      return `Working with your answer${targetLabel}`;
    case "execute-plan":
      return `Executing plan${targetLabel}`;
    case CHECK_MEASURES_ACTION:
      return `Checking measures${targetLabel}`;
    case UPDATE_TESTS_ACTION:
      return "Updating the tests";
    case "fix-machinery":
      return `Fixing how agents work${targetLabel}`;
    default:
      return null;
  }
};

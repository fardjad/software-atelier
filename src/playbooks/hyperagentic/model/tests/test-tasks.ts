import {
  isTaskFinal,
  type NewTask,
  recordArtifactId,
  type Task,
  type TaskOriginHandler,
} from "../../../../model/index.ts";
import { TEST_LAYER_RULE } from "./rules.ts";
import type { Tests } from "./schemas.ts";

/** The work that fills the view of the tests or brings it up to date, for an agent. */

const TESTS_ORIGIN = "tests";

export const UPDATE_TESTS_ACTION = "update-tests";

export const openTestsTask = (tasks: readonly Task[]): Task | undefined =>
  tasks.find((t) => t.origin?.kind === TESTS_ORIGIN && !isTaskFinal(t));

export function testsTask(tests: Tests, agent?: string): NewTask {
  const { groups, runs, version } = tests;
  const isFirst = groups.length === 0;
  const commands = runs.map((r) => `\`${r.command}\``).join(", ");
  const described = isFirst
    ? "Then read each test file"
    : `Then look at what \`show-tests\` prints, and read each test file that has no layer yet or that changed since the last run${version ? ` (commit \`${version}\`)` : ""}`;
  return {
    action: UPDATE_TESTS_ACTION,
    phase: "model",
    target: {
      kind: "artifact",
      id: "tests",
      label: "Tests",
      artifactId: recordArtifactId("tests", "default"),
    },
    message: [
      isFirst
        ? "Fill the view **Tests**, which shows all tests of the project as a test pyramid."
        : "Bring the view **Tests** up to date, which shows all tests of the project as a test pyramid.",
      "Run all tests. If the project can measure which code they run, measure that too.",
      ...(commands ? [`The last run used ${commands}.`] : []),
      "Save the result with the operation `import-tests`, also if tests fail. Convert the report of the test program into its input.",
      `${described}, and describe it with \`describe-tests\`, a few files at a time, so that nothing is lost if you have to stop.`,
      "Also save what the tests play in `played`, and what no test would notice in `gaps`. Each of these replaces the whole list, so keep the entries that are still true.",
      TEST_LAYER_RULE,
      "Do not change the code or the tests, and install nothing. If files are left without a layer, say how many in your result.",
    ].join(" "),
    origin: { kind: TESTS_ORIGIN, id: "default" },
    ...(agent ? { chosenAgent: agent } : {}),
  };
}

/** The agent saves the tests itself. The origin only keeps two agents from doing this at once. */
export const testsTasks: TaskOriginHandler = {
  kind: TESTS_ORIGIN,
  wantsResult: () => true,
  saveResult: async () => {},
};

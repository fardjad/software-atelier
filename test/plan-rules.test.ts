/** Agents only write small steps if what they read says so. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { gapTask } from "../src/playbooks/hyperagentic/chain-tasks.ts";
import type { ProblemChain } from "../src/playbooks/hyperagentic/chains.ts";
import { STEP_SIZE_RULE } from "../src/playbooks/hyperagentic/plan-rules.ts";
import { planStepTasks } from "../src/playbooks/hyperagentic/plan-step-tasks.ts";
import { HYPERAGENTIC_PLAYBOOK } from "../src/playbooks/hyperagentic/playbook.ts";
import { HYPERAGENTIC_ROLES } from "../src/playbooks/hyperagentic/roles.ts";

test("whoever writes a plan reads the same rule for the size of a step", async () => {
  const gap = { kind: "no-step", part: "plan" } as const;
  const chain = {
    ...{ problem: { slug: "slow", title: "Slow" }, discussions: [] },
    ...{ models: [], steps: [], noWork: false, gap },
  } as unknown as ProblemChain;
  const template = HYPERAGENTIC_PLAYBOOK.templates?.find(
    (t) => t.id === "executable-plan",
  );
  const texts = [
    HYPERAGENTIC_ROLES.roles?.find((r) => r.id === "architect")
      ?.systemInstructions,
    template?.guidance,
    template?.actions.find((a) => a.id === "synthesize-plan")?.prompt,
    gapTask(chain, [chain], [])?.message,
    HYPERAGENTIC_PLAYBOOK.skillFragment,
    await Bun.file(
      join(import.meta.dir, "../references/plan-report-contract.md"),
    ).text(),
  ];
  for (const text of texts) expect(text).toContain(STEP_SIZE_RULE);
});

test("reviewers and plan instructions leave the checks of a plan to the build report", () => {
  const reviewer = HYPERAGENTIC_ROLES.roles?.find((r) => r.id === "reviewer");
  const executionSection =
    HYPERAGENTIC_PLAYBOOK.skillFragment?.split("Executing a plan:")[1];
  expect(reviewer?.systemInstructions).toContain(
    "leaves the checks of the plan to the build report",
  );
  expect(STEP_SIZE_RULE).toContain(
    "leaves the checks of the plan to the build report",
  );
  expect(executionSection).toContain(
    "leaves the checks of the plan to the build report",
  );
});

test("the build report task still asks for every check of the plan", () => {
  const plan = {
    title: "Test plan",
    intent: "Test",
    constraints: [],
    invariants: [],
    steps: [],
    checks: [
      { id: "c1", label: "Typecheck", command: "bun run typecheck" },
      { id: "c2", description: "Full check", command: "bun run check" },
    ],
    measures: [],
    reportInstruction: "Report all checks.",
  };
  const task = planStepTasks.afterExecution?.("exec-1", {
    plan: [
      {
        collection: "plan",
        id: "default",
        revision: "1",
        data: plan,
        updatedAt: new Date().toISOString(),
      },
    ],
  });
  expect(task).toBeDefined();
  expect(task?.action).toBe("report-plan");
  expect(task?.message).toContain("- c1: Typecheck (`bun run typecheck`)");
  expect(task?.message).toContain("- c2: Full check (`bun run check`)");
});

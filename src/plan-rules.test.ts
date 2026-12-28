/** Agents only write small steps if what they read says so. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { gapTask } from "./playbooks/hyperagentic/chain-tasks.ts";
import type { ProblemChain } from "./playbooks/hyperagentic/chains.ts";
import { STEP_SIZE_RULE } from "./playbooks/hyperagentic/plan-rules.ts";
import { HYPERAGENTIC_PLAYBOOK } from "./playbooks/hyperagentic/playbook.ts";
import { HYPERAGENTIC_ROLES } from "./playbooks/hyperagentic/roles.ts";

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

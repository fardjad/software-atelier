import { afterEach, expect, test } from "bun:test";
import { asNewTask, localNameOf } from "../src/model/index.ts";
import {
  type ExecutablePlan,
  stepTask,
} from "../src/playbooks/hyperagentic/model/plans/index.ts";

import { cleanUpAgents, setUpAgents } from "./support/agent-harness.ts";

afterEach(cleanUpAgents);

async function openWorkspace() {
  const web = await setUpAgents();
  const [init] = await web.user.manageInitiatives.listInitiatives();
  if (!init) throw new Error("missing initiative");
  await web.user.manageInstances.setActiveAgents(localNameOf(init), {
    roles: [{ id: "hyperagentic.engineer" }, { id: "hyperagentic.reviewer" }],
    instances: ["engineer-1", "engineer-2", "engineer-3"],
  });
  return { useCases: web.user, initiativeId: init.id };
}

test("stepTask and asNewTask preserve contextGroup and dependsOn", () => {
  const plan: ExecutablePlan = {
    title: "Demo",
    intent: "",
    constraints: [],
    invariants: [],
    steps: [
      {
        id: "step-a",
        title: "Step A",
        description: "",
        status: "done",
        role: "hyperagentic.engineer",
        contextGroup: "grp-1",
      },
      {
        id: "step-b",
        title: "Step B",
        description: "",
        status: "pending",
        role: "hyperagentic.engineer",
        contextGroup: "grp-1",
        dependsOn: ["step-a"],
      },
    ],
    checks: [],
    measures: [],
    reportInstruction: "",
    updatedAt: new Date().toISOString(),
  };
  const stepB = plan.steps[1];
  if (!stepB) throw new Error("missing stepB");
  const task = stepTask(plan, stepB);
  expect(task.contextGroup).toBe("grp-1");
  expect(task.dependsOn).toEqual(["step-a"]);

  const projected = asNewTask(task);
  expect(projected.contextGroup).toBe("grp-1");
  expect(projected.dependsOn).toEqual(["step-a"]);
});

test("claimNextSignal delivers effectiveRole and enforces affinity while preserving notThreads", async () => {
  const { useCases, initiativeId } = await openWorkspace();
  await useCases.saveRecord.upsertRecord(
    "plan",
    {
      title: "Demo",
      intent: "",
      constraints: [],
      invariants: [],
      steps: [
        {
          id: "s1",
          title: "S1",
          description: "",
          status: "done",
          role: "hyperagentic.engineer",
          contextGroup: "cg-a",
        },
        {
          id: "s2",
          title: "S2",
          description: "",
          status: "pending",
          role: "hyperagentic.engineer",
          contextGroup: "cg-a",
          dependsOn: ["s1"],
        },
        {
          id: "s3",
          title: "S3",
          description: "",
          status: "pending",
          role: "hyperagentic.engineer",
          contextGroup: "cg-b",
        },
        {
          id: "rev",
          title: "Rev",
          description: "",
          status: "pending",
          role: "hyperagentic.reviewer",
        },
      ],
      checks: [],
      measures: [],
      reportInstruction: "",
      updatedAt: new Date().toISOString(),
    },
    "default",
  );

  // Emit two tasks in execution exe-1 and a reassigned review task
  await useCases.sendSignal.send({
    signalTarget: "workspace",
    tasks: [
      {
        action: "execute-plan",
        phase: "plan",
        message: "Do S3",
        origin: { kind: "plan-step", id: "s3" },
        series: "exe-1",
        contextGroup: "cg-b",
      },
      {
        action: "execute-plan",
        phase: "plan",
        message: "Do S2",
        origin: { kind: "plan-step", id: "s2" },
        series: "exe-1",
        contextGroup: "cg-a",
        dependsOn: ["s1"],
      },
    ],
  });

  // Claim with affinity for cg-a / afterOriginId s1 -> must pick S2 over S3
  const claimed = await useCases.claimTasks.claimNext(
    undefined,
    60_000,
    undefined,
    {
      agent: "hyperagentic.engineer",
      instance: "engineer-1",
      initiativeId,
      affinity: { series: "exe-1", contextGroup: "cg-a", afterOriginId: "s1" },
    },
  );
  expect(claimed?.tasks).toHaveLength(1);
  expect(claimed?.tasks[0]?.origin?.id).toBe("s2");
  expect(claimed?.tasks[0]?.effectiveRole).toBe("hyperagentic.engineer");
  expect(claimed?.tasks[0]?.contextGroup).toBe("cg-a");
  expect(claimed?.tasks[0]?.dependsOn).toEqual(["s1"]);

  // Wrong execution returns null
  const miss = await useCases.claimTasks.claimNext(
    undefined,
    60_000,
    undefined,
    {
      agent: "hyperagentic.engineer",
      instance: "engineer-1",
      initiativeId,
      affinity: { series: "exe-other", contextGroup: "cg-b" },
    },
  );
  expect(miss).toBeNull();

  // Reassigned review task still delivers effectiveRole: "hyperagentic.reviewer"
  await useCases.sendSignal.send({
    signalTarget: "workspace",
    tasks: [
      {
        action: "execute-plan",
        phase: "plan",
        message: "Review",
        origin: { kind: "plan-step", id: "rev" },
        chosenAgent: "hyperagentic.engineer",
        series: "exe-1",
        contextGroup: "cg-a",
      },
    ],
  });
  // Finish s2 so project files are free for s3 and rev
  const s2TaskId = claimed?.tasks[0]?.id;
  const s2ClaimId = claimed?.claimId;
  if (!s2TaskId || !s2ClaimId) throw new Error("missing s2 claim");
  await useCases.finishTasks.finish({
    taskIds: [s2TaskId],
    claimId: s2ClaimId,
    result: "done",
    summary: "Done s2",
  });

  const revClaim = await useCases.claimTasks.claimNext(
    undefined,
    60_000,
    undefined,
    {
      agent: "hyperagentic.engineer",
      instance: "engineer-2",
      initiativeId,
    },
  );
  expect(revClaim?.tasks[0]?.origin?.id).toBe("s3");
  const s3TaskId = revClaim?.tasks[0]?.id;
  const s3ClaimId = revClaim?.claimId;
  if (!s3TaskId || !s3ClaimId) throw new Error("missing s3 claim");
  await useCases.finishTasks.finish({
    taskIds: [s3TaskId],
    claimId: s3ClaimId,
    result: "done",
    summary: "Done s3",
  });

  expect(
    await useCases.claimTasks.claimNext(undefined, 60_000, undefined, {
      agent: "hyperagentic.engineer",
      instance: "engineer-1",
      initiativeId,
      affinity: { series: "exe-1", contextGroup: "cg-a" },
    }),
  ).toBeNull();
  const revClaim2 = await useCases.claimTasks.claimNext(
    undefined,
    60_000,
    undefined,
    {
      agent: "hyperagentic.engineer",
      instance: "engineer-3",
      initiativeId,
    },
  );
  expect(revClaim2?.tasks[0]?.origin?.id).toBe("rev");
  expect(revClaim2?.tasks[0]?.effectiveRole).toBe("hyperagentic.reviewer");
});

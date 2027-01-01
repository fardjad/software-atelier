import { afterEach, describe, expect, test } from "bun:test";
import { resultText } from "../src/application/signals/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { OriginOverview } from "../src/model/index.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/model/plans/index.ts";
import {
  accessTo,
  cleanUpAgents,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./support/agent-harness.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import { moveTime } from "./support/clock.ts";
import { finishCall } from "./support/model-service.ts";
import { playedChanges } from "./support/played-changes.ts";
import { playedShell } from "./support/played-shell.ts";
import { runHere } from "./support/program.ts";
import { closeServers, serverFor } from "./support/server.ts";
import { aMoment, until } from "./support/turns.ts";
import { newWorkspace, repositoryOf } from "./support/workspace.ts";

afterEach(cleanUpAgents);

afterEach(closeServers);

/** A workspace with a plan where b needs a, and c needs b. The test plays the files of its project. */
async function setup() {
  const workspace = newWorkspace();
  const changes = playedChanges();
  const useCases = createTestUseCases(
    repositoryOf(workspace),
    new InMemoryEventBus(),
    { changes },
  );
  const { write } = changes;
  return { workspace, write, ...(await withPlan(useCases)) };
}

async function withPlan(useCases: UseCases) {
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  await useCases.saveRecord.upsertRecord("plan", {
    title: "P",
    steps: [
      { id: "a", title: "First" },
      { id: "b", title: "Second", dependsOn: ["a"] },
      { id: "c", title: "Third", dependsOn: ["b"] },
      { id: "x", title: "Unrelated" },
    ],
  });
  const send = (...ids: readonly string[]) =>
    useCases.sendSignal.send({
      tasks: ids.map((id) => ({
        action: "execute-plan",
        phase: "plan",
        origin: { kind: "plan-step", id },
        message: `Do ${id}`,
      })),
    });
  const claim = async () => {
    const work = await useCases.claimTasks.claimNext();
    if (!work) throw new Error("Nothing to claim");
    const finish = (index: number, summary: string, next?: string) =>
      useCases.finishTasks.finish({
        taskIds: [work.tasks[index]?.id ?? ""],
        claimId: work.signal.tasks[index]?.claimId ?? "",
        result: "done",
        summary,
        ...(next ? { next } : {}),
      });
    return { ...work, finish };
  };
  const step = async (id: string): Promise<OriginOverview> => {
    const found = (await useCases.readSignals.listOriginOverview()).find(
      (s) => s.id === id,
    );
    if (!found) throw new Error(`No step ${id}`);
    return found;
  };
  return { useCases, send, claim, step };
}

describe("the work of others", () => {
  test("the next agent gets the result, and one line for other steps", async () => {
    const { write, send, claim, step } = await setup();
    await send("a");
    const first = await claim();
    expect(first.tasks[0]?.context).toBeUndefined();
    write("src/old.ts", "two");
    write("src/new.ts", "new");
    await first.finish(0, "Built the first part", "Call it with care");
    expect((await step("a")).result).toMatchObject({
      summary: "Built the first part",
      next: "Call it with care",
      changes: { files: ["src/new.ts", "src/old.ts"], fileCount: 2 },
    });

    await send("b");
    const second = await claim();
    const context = second.tasks[0]?.context ?? "";
    expect(context).toContain("Built the first part");
    expect(context).toContain("For the next agent: Call it with care");
    expect(context).toContain("todo c: Third");
    expect(context).not.toContain("Unrelated");
    expect((await step("b")).status).toBe("running");
  });

  test("changes can be opened for a step or for one file", async () => {
    const { useCases, write, send, claim, step } = await setup();
    await send("a", "b");
    const work = await claim();
    write("src/old.ts", "two\n");
    await work.finish(0, "First");
    write("src/other.ts", "three\n");
    await work.finish(1, "Second");

    const a = await step("a");
    const all = await useCases.readSignals.readOriginChanges(a);
    expect(all).toContain("+two");
    expect(all?.length).toBe(a.result?.changes?.size ?? -1);
    // Each result covers only what changed after the one before it.
    const b = await step("b");
    expect(b.result?.changes?.files).toEqual(["src/other.ts"]);
    expect(
      await useCases.readSignals.readOriginChanges(b, "src/other.ts"),
    ).toContain("+three");
    expect(await useCases.readSignals.readOriginChanges(b, "src/old.ts")).toBe(
      "",
    );
    expect(
      await useCases.readSignals.readOriginChanges(await step("x")),
    ).toBeNull();
  });

  test("what the next agent gets is limited", async () => {
    const { send, claim, step } = await setup();
    await send("a");
    const work = await claim();
    await expect(work.finish(0, "Done", "x".repeat(1001))).rejects.toThrow(
      "at most 1000 characters",
    );
    expect((await step("a")).status).toBe("running");
  });
});

const BOTH_PASSED = [1, 2].map((number) => ({ number, result: "passed" }));

/** A plan that several agents share: a and b are code, r reviews them, and d comes last. */
async function share(options: { readonly reportInstruction?: string } = {}) {
  const web = await setUpAgents();
  const { user, initiativeId } = web;
  await user.manageRoles.changeSharedSettings(
    ["hyperagentic.reviewer"],
    () => ({
      model: "a/model",
      min: 0,
      max: 1,
    }),
  );
  await user.saveRecord.upsertRecord("plan", {
    title: "P",
    ...options,
    steps: [
      {
        id: "a",
        title: "First",
        role: "hyperagentic.implementer",
        acceptance: ["`bun test` passes", "It is documented"],
      },
      {
        id: "b",
        title: "Second",
        role: "hyperagentic.implementer",
        dependsOn: ["a"],
      },
      {
        id: "r",
        title: "Review",
        role: "hyperagentic.reviewer",
        dependsOn: ["b"],
      },
      { id: "d", title: "Docs", role: "hyperagentic.editor", dependsOn: ["r"] },
    ],
    checks: [{ id: "tests", description: "All tests", command: "bun test" }],
  });
  const post = async (path: string, body: object = {}) =>
    (
      await web.fetch(
        `${web.url()}/api/initiatives/${initiativeId}/playbooks/hyperagentic/${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      )
    ).status;
  const steps = async () => {
    const plan = (await user.readContent.getRecord("plan", "default"))?.data as
      | ExecutablePlan
      | undefined;
    return Object.fromEntries((plan?.steps ?? []).map((s) => [s.id, s]));
  };
  const reports = async () =>
    (await user.readSnapshot.getSnapshot()).signals.filter(
      (s) => s.tasks[0]?.action === "report-plan",
    );
  const { instances } = web.connect();
  /** The instance that has a task for this step now. */
  const doing = (id: string) =>
    until(`an agent for ${id}`, async () => {
      const { signals } = await user.readSnapshot.getSnapshot();
      const task = signals
        .flatMap((s) => s.tasks)
        .findLast((t) => t.origin?.id === id && t.status === "running");
      return instances.find(
        (i) => !i.stopped && task && i.taskIds().includes(task.id),
      );
    });
  const end = async (
    id: string,
    result: "done" | "failed" = "done",
    more: object = {},
  ) => {
    const agent = await doing(id);
    // A report says what came before it.
    moveTime(1);
    await agent.call("finish", {
      taskIds: agent.taskIds(),
      result,
      summary: `${id} ${result}`,
      checks: agent.prompt()?.includes("### Checks") ? BOTH_PASSED : [],
      ...more,
    });
    agent.settle();
    return agent;
  };
  const reporting = async () => {
    const last = await until("a report", async () => {
      const task = (await reports()).at(-1)?.tasks?.[0];
      return task?.status === "running" ? task : undefined;
    });
    return doing(last.origin?.id ?? "");
  };
  return { ...web, post, steps, reports, doing, end, reporting };
}

describe("a plan that several agents share", () => {
  test("one task for the report comes after the last step, and another after trying again", async () => {
    const plan = await share({ reportInstruction: "Say what it cost." });
    expect(await plan.post("plan/execute")).toBe(201);
    await plan.end("a");
    // The steps after it are skipped, and nothing is left to do.
    await plan.end("b", "failed");
    const editor = await plan.reporting();
    expect(editor.setup.role.id).toBe("hyperagentic.editor");
    expect(editor.prompt()).toContain("- tests: All tests (`bun test`)");
    expect(editor.prompt()).toContain("Say what it cost.");
    expect((await plan.steps()).r?.status).toBe("pending");
    await editor.finish("done", "Reported");
    editor.settle();

    // Trying again belongs to the same execution, however many steps are sent.
    expect(await plan.post("plan/execute", { stepIds: ["b", "r", "d"] })).toBe(
      201,
    );
    await plan.end("b");
    await plan.end("r");
    expect(await plan.reports()).toHaveLength(1);
    await plan.end("d");
    await plan.reporting();
    const [first, second] = await plan.reports();
    expect(second?.tasks[0]?.origin).toEqual(first?.tasks[0]?.origin);
    expect(await plan.reports()).toHaveLength(2);
  });

  test("a report that nobody finished is withdrawn when the plan goes on", async () => {
    const plan = await share();
    await plan.post("plan/execute");
    await plan.end("a");
    await plan.end("b", "failed");
    await plan.reporting();
    const last = async () =>
      (await plan.reports()).map((s) => s.tasks[0]?.status);
    expect(await last()).toEqual(["running"]);

    await plan.post("plan/execute", { stepIds: ["b", "r", "d"] });
    await plan.doing("b");
    expect(await last()).toEqual(["closed"]);
    for (const id of ["b", "r", "d"]) await plan.end(id);
    await plan.reporting();
    expect(await last()).toEqual(["closed", "running"]);
  });

  test("a single step, and a plan that the external agent does, create no report", async () => {
    const plan = await share();
    expect(await plan.post("plan/execute", { stepIds: ["a"] })).toBe(201);
    await plan.end("a");
    await until("a is done", async () => (await plan.steps()).a?.completedAt);
    expect(await plan.reports()).toHaveLength(0);

    const own = await setup();
    await own.useCases.sendSignal.send({
      tasks: ["a", "b"].map((id) => ({
        action: "execute-plan",
        origin: { kind: "plan-step", id },
        series: "exe-1",
        message: id,
      })),
    });
    const work = await own.claim();
    await work.finish(0, "One");
    await work.finish(1, "Two");
    expect(
      (await own.useCases.readSnapshot.getSnapshot()).signals,
    ).toHaveLength(1);
  });

  test("a step is only done if each check has a result, and one that did not run says so", async () => {
    const plan = await share();
    await plan.post("plan/execute", { stepIds: ["a"] });
    const agent = await plan.doing("a");
    expect(agent.prompt()).toContain(
      "1. `bun test` passes\n2. It is documented",
    );
    const finish = (checks: readonly object[]) =>
      agent.call("finish", {
        taskIds: agent.taskIds(),
        result: "done",
        summary: "Did it",
        checks,
      });
    await expect(finish([{ number: 1, result: "failed" }])).rejects.toThrow(
      "This check failed: `bun test` passes.",
    );
    await expect(finish([{ number: 3, result: "passed" }])).rejects.toThrow(
      "no check 3",
    );
    expect((await plan.steps()).a?.status).toBe("pending");
    const first = { number: 1, result: "passed" };
    await expect(finish([first])).rejects.toThrow(
      "These checks have no result:\n2. It is documented\n",
    );
    expect((await plan.steps()).a?.status).toBe("pending");
    await finish([first, { number: 2, result: "not-run", note: "No docs" }]);
    expect((await plan.steps()).a?.result?.checks).toEqual([
      { check: "`bun test` passes", result: "passed" },
      { check: "It is documented", result: "not-run", note: "No docs" },
    ]);
    const [source] = await plan.user.readSignals.listOriginOverview();
    expect(resultText(source as OriginOverview)).toContain(
      "Not run: It is documented",
    );
  });

  test("`finish --check` records the checks of a step, and refuses done with a failed one", async () => {
    const { workspace, useCases, send, claim, step } = await setup();
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [{ id: "a", title: "First", acceptance: ["It works"] }],
    });
    await send("a");
    await serverFor(workspace);
    const work = await claim();
    const finish = async (check: string) => {
      const { code, err } = await runHere([
        ...["finish", work.tasks[0]?.id ?? ""],
        ...["--claim", work.signal.claimId ?? "", "--as", "done"],
        ...["--summary", "Did it", "--check", check],
        ...["--workspace", workspace],
      ]);
      return { exit: code, stderr: err };
    };
    const refused = await finish("1=failed: it does not");
    expect(refused.stderr).toContain("This check failed: It works.");
    expect(refused.exit).not.toBe(0);
    expect((await finish("1=passed")).exit).toBe(0);
    expect((await step("a")).result?.resultFields?.checks).toEqual([
      { check: "It works", result: "passed" },
    ]);
  });

  test("a report cannot say that a check passed which did not run", async () => {
    const { useCases } = await setup();
    const report = (check: object) =>
      useCases.saveRecord.upsertRecord("report", {
        summary: "Done",
        checkResults: [{ checkId: "tests", details: "", ...check }],
      });
    await expect(report({ passed: true, notRun: true })).rejects.toThrow(
      "cannot have passed",
    );
    await report({ passed: false, notRun: true });
  });

  test("the findings of a review go back to the step, and the plan continues", async () => {
    const plan = await share();
    await plan.post("plan/execute");
    await plan.end("a");
    await plan.end("b");
    const reviewer = await plan.doing("r");
    const fail = (about: string) =>
      reviewer.call("finish", {
        taskIds: reviewer.taskIds(),
        result: "failed",
        summary: "The total is wrong for 0.",
        about: [about],
      });
    await expect(fail("nothing")).rejects.toThrow("no other origin");
    await expect(fail("d")).rejects.toThrow("comes after this one");
    await fail("a");
    reviewer.settle();
    const first = await plan.reporting();
    expect((await plan.steps()).d?.status).toBe("pending");
    await first.finish("done", "Reported");
    first.settle();

    expect(await plan.post("plan/steps/b/send-back")).toBe(400);
    expect(await plan.post("plan/steps/r/send-back")).toBe(201);
    const again = await plan.doing("a");
    expect(again.setup.role.id).toBe("hyperagentic.implementer");
    expect(again.prompt()).toContain("The total is wrong for 0.");
    // The step in between is still done, but the review waits for the one that is fixed.
    const { a, b, r } = await plan.steps();
    expect([a?.status, b?.status, r?.status]).toEqual([
      "pending",
      "done",
      "pending",
    ]);
    expect(r?.dependsOn).toEqual(["b", "a"]);
    await plan.end("a");
    expect((await plan.doing("r")).prompt()).toContain(
      "See whether they are fixed",
    );
    await plan.end("r");
    await plan.end("d");
    await plan.reporting();
    expect(await plan.reports()).toHaveLength(2);
    const after = await plan.steps();
    expect(Object.values(after).map((s) => s.status)).toEqual([
      "done",
      "done",
      "done",
      "done",
    ]);
    expect(after.a?.findings).toBeUndefined();
  });

  test("findings go back by themselves until the limit, then the plan stops", async () => {
    const plan = await share();
    expect(await plan.post("plan/execute", { maxRounds: -1 })).toBe(400);
    expect(await plan.post("plan/execute", { maxRounds: 2 })).toBe(201);
    await plan.end("a");
    await plan.end("b");
    const about = { about: ["a"] };
    for (const round of [1, 2]) {
      await plan.end("r", "failed", { ...about, summary: `Wrong ${round}.` });
      const again = await plan.doing("a");
      expect(again.prompt()).toContain(`Wrong ${round}.`);
      // The step after the review still waits, and no report came too early.
      const { r, b } = await plan.steps();
      expect([r?.status, b?.status, r?.note]).toEqual([
        "pending",
        "done",
        undefined,
      ]);
      expect(r?.rounds).toMatchObject({ max: 2, sent: { length: round } });
      expect(await plan.reports()).toHaveLength(0);
      await plan.end("a");
    }
    await plan.end("r", "failed", { ...about, summary: "Wrong 3." });
    const editor = await plan.reporting();
    await editor.finish("done", "Reported");
    editor.settle();
    const { r, a } = await plan.steps();
    expect([a?.status, r?.status, r?.note]).toEqual([
      "done",
      "blocked",
      "Wrong 3.",
    ]);
    expect(r?.rounds?.sent.map((s) => s.text)).toEqual([
      "Wrong 1.",
      "Wrong 2.",
    ]);

    // The user allows one more round, and the limit is still used up afterwards.
    expect(await plan.post("plan/steps/r/send-back")).toBe(201);
    await plan.end("a");
    await plan.end("r", "failed", about);
    await until("r stops", async () => (await plan.steps()).r?.note);
    expect((await plan.steps()).r).toMatchObject({
      status: "blocked",
      rounds: { max: 2, sent: { length: 3 } },
    });
  });

  test("findings that nobody can correct now wait for the user", async () => {
    const plan = await share();
    const stops = async (more: object) => {
      await plan.end("r", "failed", more);
      await until("r stops", async () => (await plan.steps()).r?.note);
      expect((await plan.steps()).r?.rounds?.sent).toEqual([]);
    };
    await plan.post("plan/execute", { maxRounds: 2 });
    await plan.end("a");
    await plan.end("b");
    // It names no step.
    await stops({});
    // The user put the step on hold. A review that is tried again keeps its limit.
    const { user } = plan;
    const saved = (await user.readContent.getRecord("plan", "default"))
      ?.data as unknown as ExecutablePlan;
    await user.saveRecord.upsertRecord("plan", {
      ...saved,
      steps: saved.steps.map((s) =>
        s.id === "a"
          ? { ...s, status: "on-hold" }
          : s.id === "r"
            ? { ...s, dependsOn: ["b"] }
            : s,
      ),
    });
    expect(await plan.post("plan/execute", { stepIds: ["r"] })).toBe(201);
    await stops({ about: ["a"] });
    expect((await plan.steps()).a?.status).toBe("on-hold");
    expect((await plan.steps()).r?.rounds?.max).toBe(2);
  });

  test("external agents get their own steps back", async () => {
    const plan = await share();
    const { user, initiativeId } = plan;
    const as = async (agent: string) => {
      const work = await user.claimTasks.claimNext(
        undefined,
        undefined,
        undefined,
        {
          external: true,
          initiativeId,
          agent,
        },
      );
      const ids = work?.tasks?.map((t) => t.origin?.id) ?? [];
      const finish = (id: string, more: object = {}) =>
        user.finishTasks.finish({
          taskIds: (work?.tasks ?? [])
            .filter((t) => t.origin?.id === id)
            .map((t) => t.id),
          claimId: work?.claimId ?? "",
          result: "done",
          summary: `${id} by ${agent}`,
          resultFields: { checks: id === "a" ? BOTH_PASSED : [] },
          ...more,
        });
      return { ids, finish, work };
    };
    for (const id of ["claude", "other", "codex"]) {
      await user.manageExternalAgents.announceExternalAgent({
        id,
        initiativeId,
        name: id,
      });
    }
    await plan.post("plan/execute", {
      maxRounds: 1,
      agents: { a: "claude", b: "other", r: "codex", d: "claude" },
    });
    const first = await as("claude");
    await first.finish("a");
    await (await as("other")).finish("b");
    const review = await as("codex");
    expect(review.ids).toContain("r");
    await review.finish("r", {
      result: "failed",
      summary: "Both are wrong.",
      about: ["a", "b"],
    });
    const again = await as("claude");
    expect(again.ids).toContain("a");
    expect(again.work?.tasks[0]?.message).toContain("Both are wrong.");
    await again.finish("a");
    const second = await as("other");
    expect(second.ids).toEqual(["b"]);
    await second.finish("b");
    expect((await as("claude")).ids).not.toContain("r");
    expect((await as("codex")).ids).toEqual(["r"]);
  });

  test("a step from the archive comes back if a review is about it", async () => {
    const plan = await share();
    await plan.post("plan/execute", { stepIds: ["a", "b"] });
    await plan.end("a");
    await plan.end("b");
    await until("b is done", async () => (await plan.steps()).b?.completedAt);
    expect(await plan.post("plan/archive-done")).toBe(200);
    await plan.post("plan/execute", { stepIds: ["r"] });
    await plan.end("r", "failed", { about: ["a"] });
    expect(await plan.post("plan/steps/r/send-back")).toBe(201);
    await plan.doing("a");
    expect(Object.keys(await plan.steps())).toEqual(["a", "r", "d"]);
  });

  test("a review runs checks only while nobody changes project files", async () => {
    const plan = await share();
    await plan.user.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [
        { id: "a", title: "First", role: "hyperagentic.implementer" },
        { id: "b", title: "Second", role: "hyperagentic.implementer" },
        { id: "r", title: "Review", role: "hyperagentic.reviewer" },
      ],
    });
    await plan.post("plan/execute");
    const reviewer = await plan.doing("r");
    const implementer = await plan.doing("a");
    const place = (call: object) => reviewer.call("place", call);
    expect(await place({ checks: true })).toEqual({
      wait: 'Project files are in use by "First"',
    });
    // The one that changes files keeps them until it is done.
    expect(await implementer.call("place", { checks: true })).toEqual({});
    expect(await implementer.call("place", { release: true })).toEqual({
      kept: true,
    });
    // It is still busy, so the reviewer comes before the next step.
    await implementer.finish("done", "Did it");
    expect(await place({ checks: true })).toEqual({});
    implementer.settle();
    await until("the reason", async () =>
      Object.values(
        (await plan.user.readSnapshot.getSnapshot()).taskHoldups ?? {},
      ).includes('Project files are in use by "Review"'),
    );
    expect(await place({ release: true })).toEqual({});
    expect(await place({ release: true })).toEqual({ kept: true });
    await plan.end("b");
    expect((await plan.steps()).b?.status).toBe("done");
  });
});

test("only one agent commits at a time", async () => {
  const service = modelService(({ messages, last, taskIds }) => {
    if (messages.at(-1)?.role !== "user") return finishCall(taskIds);
    const file = last.includes("Do one") ? "one.md" : "two.md";
    return {
      tool: "bash",
      input: { command: `git add ${file} && git commit -m ${file}` },
    };
  });
  const log: string[] = [];
  const first = Promise.withResolvers<void>();
  const shell = playedShell(async () => {
    log.push("start");
    await first.promise;
    log.push("end");
    return {};
  });
  const web = await setUpAgents();
  await web.user.manageRoles.changeSharedSettings(
    ["assistant", "hyperagentic.editor"],
    () => ({ model: "a/model", shell: true }),
  );
  web.connect(SLOWER, accessTo(service.address), await piInstances({ shell }));
  const both = [
    await web.comment("Do one", "goals", "hyperagentic.editor"),
    await web.comment("Do two", "costs", "assistant"),
  ];
  await until("both want to commit", () => service.requests.length === 2);
  await until("the first one commits", () => log.length > 0);
  await aMoment();
  expect(log).toEqual(["start"]);
  first.resolve();
  await untilDone(web, both);
  expect(log).toEqual(["start", "end", "start", "end"]);
}, 20_000);

const untilDone = (
  web: Awaited<ReturnType<typeof setUpAgents>>,
  comments: readonly Parameters<typeof web.taskOf>[0][],
) =>
  until("all tasks are done", async () =>
    (await Promise.all(comments.map(web.taskOf))).every(
      (task) => task?.status === "done",
    ),
  );

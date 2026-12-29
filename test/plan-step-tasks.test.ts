import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "../src/application/atelier-service.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/schemas.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const step = (id: string) => ({ id, title: `Step ${id}` });
const waitsFor = { collection: "questions", id: "q1" };

/** A plan with three steps, and one question to wait for. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-plan-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const service = new AtelierService(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
    { playbooks: EMBEDDED_PLAYBOOK_BUNDLES, origin: "browser" },
  );
  await service.createInitiative({ title: "A" });
  const { app } = await createAtelierAppWithExtensions({
    service,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const savePlan = (...ids: readonly string[]) =>
    service.upsertRecord("plan", { title: "P", steps: ids.map(step) });
  await savePlan("a", "b", "c");
  await service.upsertRecord("questions", { title: "Which?" }, "q1");

  const api = (method: string, path: string, body: object = {}) =>
    app.request(`/api/initiatives/a/playbooks/hyperagentic/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const execute = async (...stepIds: readonly string[]) =>
    (await api("POST", "plan/execute", stepIds.length ? { stepIds } : {}))
      .status;
  const steps = async () => {
    const plan = await service.getRecord("plan", "default");
    const data = plan?.data as unknown as ExecutablePlan | undefined;
    return Object.fromEntries((data?.steps ?? []).map((s) => [s.id, s]));
  };
  const claim = async () => {
    const claimed = await service.claimNextSignal();
    if (!claimed) return null;
    const { signal, tasks } = claimed;
    return {
      signal,
      tasks,
      claimId: signal.claimId ?? "",
      task: Object.fromEntries(tasks.map((i) => [i.target?.id ?? "", i.id])),
    };
  };
  const start = async (...stepIds: readonly string[]) => {
    expect(await execute(...stepIds)).toBe(201);
    const claimed = await claim();
    if (!claimed) throw new Error("Nothing to claim");
    const finish = (
      ids: readonly string[],
      result: "done" | "failed" | "skipped" | "waiting",
      summary?: string,
    ) =>
      service.finishTasks({
        taskIds: ids.map((id) => claimed.task[id] ?? ""),
        claimId: claimed.claimId,
        result,
        ...(summary ? { summary } : {}),
        ...(result === "waiting" ? { waitsFor } : {}),
      });
    return { ...claimed, finish };
  };
  const answer = () =>
    api("POST", "questions/q1/answer", { freeText: "This one" });
  return { service, api, savePlan, execute, steps, claim, start, answer };
}

test("a step and one that depends on it wait for an answer while another finishes", async () => {
  const { service, steps, claim, start, answer } = await setup();
  const { finish } = await start();
  await finish(["a", "b"], "waiting");
  await finish(["c"], "done", "Built c");
  expect(await steps()).toMatchObject({
    a: { status: "waiting", waitsFor },
    b: { status: "waiting", waitsFor },
    c: { status: "done", note: "Built c" },
  });
  expect(await claim()).toBeNull();

  await answer();
  const next = await claim();
  expect(next?.tasks.map((i) => [i.target?.id, i.answer?.id])).toEqual([
    ["a", "q1"],
    ["b", "q1"],
  ]);
  expect((await steps()).a?.status).toBe("pending");
  expect((await steps()).a?.waitsFor).toBeUndefined();
  await service.finishTasks({
    taskIds: Object.values(next?.task ?? {}),
    claimId: next?.claimId ?? "",
    result: "done",
    summary: "Built both",
  });
  expect((await steps()).b).toMatchObject({
    status: "done",
    note: "Built both",
  });
  expect(await claim()).toBeNull();
});

test("a failed step shows its reason and runs again, and a dependent step is skipped", async () => {
  const { service, steps, execute, start } = await setup();
  const { signal, finish } = await start();
  await finish(["a"], "failed", "No access");
  await finish(["b"], "skipped", "Step a failed");
  await finish(["c"], "done", "Built c");
  expect(await steps()).toMatchObject({
    a: { status: "blocked", note: "No access" },
    b: { status: "pending", note: "Step a failed" },
  });

  const again = await start("a");
  expect((await steps()).a?.status).toBe("pending");
  // The step is with an agent again, so its old task cannot be sent a second time.
  await expect(
    service.sendTasksAgain(signal.id, [`${signal.id}.1`]),
  ).rejects.toThrow("already has it");
  await again.finish(["a"], "done", "Built a");
  expect((await steps()).a).toMatchObject({ status: "done", note: "Built a" });
  // Executing everything takes only what is left.
  expect((await start()).tasks.map((i) => i.target?.id)).toEqual(["b"]);
  expect(await execute()).toBe(400);
});

test("finishing the signal leaves unfinished steps open", async () => {
  const { service, steps, start } = await setup();
  const { signal, claimId, finish } = await start();
  await finish(["a"], "done", "Built a");
  await service.finishSignal(signal.id, "All done", claimId);
  expect(await steps()).toMatchObject({
    a: { status: "done" },
    b: { status: "pending" },
    c: { status: "pending" },
  });
  expect((await start()).tasks).toHaveLength(2);
});

test("holding or removing a step wins over the result of the agent", async () => {
  const { api, savePlan, steps, start } = await setup();
  const { finish } = await start();
  await api("PATCH", "plan/steps/a", { status: "on-hold" });
  expect((await finish(["a"], "done", "Built a")).withdrawn).toHaveLength(1);
  expect((await steps()).a?.status).toBe("on-hold");

  await savePlan("a", "c");
  const { finished, withdrawn } = await finish(["b", "c"], "done", "Built");
  expect(finished).toHaveLength(1);
  expect(withdrawn).toHaveLength(1);
  expect((await steps()).c?.status).toBe("done");
});

test("executing twice does not create a second task for a step", async () => {
  const { service, execute } = await setup();
  await execute("a");
  await execute();
  expect(await execute()).toBe(400);
  const { signals } = await service.getSnapshot();
  const sources = signals.flatMap((s) => s.tasks.map((t) => t.source?.id));
  expect(sources).toEqual(["a", "b", "c"]);
});

test("clearing the archive removes dependencies on the steps in it", async () => {
  const { service, api, steps } = await setup();
  await service.upsertRecord("plan", {
    title: "P",
    steps: [
      { ...step("a"), status: "done" },
      { ...step("b"), dependsOn: ["a"] },
      { ...step("c"), dependsOn: ["a", "b"] },
    ],
  });
  await api("POST", "plan/archive-done");
  expect((await steps()).c?.dependsOn).toEqual(["a", "b"]);
  expect((await service.validateInitiative()).valid).toBe(true);
  await api("DELETE", "plan/archived");
  expect((await steps()).b?.dependsOn).toEqual([]);
  expect((await steps()).c?.dependsOn).toEqual(["b"]);
  expect((await service.validateInitiative()).valid).toBe(true);
});

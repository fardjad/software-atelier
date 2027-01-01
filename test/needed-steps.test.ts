/** Finished steps show that the work for a page is done, so they are not lost with a new plan. */
import { afterEach, expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/model/plans/index.ts";
import { runHere } from "./support/program.ts";
import { appOfSam, closeServers, serverFor } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { newWorkspace } from "./support/workspace.ts";

afterEach(async () => {
  await closeServers();
});

const step = (id: string, carriesOut: readonly string[] = [], more = {}) => ({
  id,
  title: `Step ${id}`,
  carriesOut,
  ...more,
});
const done = (id: string, carriesOut: readonly string[] = [], more = {}) =>
  step(id, carriesOut, { status: "done", ...more });

/** An initiative in which the work for the problem `slow` can be finished. */
async function setup() {
  const dir = newWorkspace();
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events, { origin: "browser" });
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const page = (
    slug: string,
    pageType: string,
    phase: string,
    ...dependsOn: string[]
  ) =>
    useCases.savePage.upsertPage({
      slug,
      pageType,
      phase,
      dependsOn,
      title: slug,
      summary: "",
      body: `About ${slug}`,
    });
  for (const problem of ["slow", "loud"]) {
    await page(problem, "problem-brief", "discover");
    await page(`about-${problem}`, "note", "discuss", problem);
    await useCases.saveRecord.upsertRecord(
      "decisions",
      {
        title: problem,
        verdict: "Yes",
        status: "accepted",
        problems: [problem],
        approval: { kind: "quote", quote: "Yes" },
      },
      `do-${problem}`,
    );
    await useCases.saveRecord.upsertRecord(
      "chains",
      { problem, needsModel: false, needsImpact: false },
      `chain-${problem}`,
    );
  }
  await useCases.reconcile.markArtifactsReconciled();
  const { app } = await appOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const api = (method: string, path: string, body?: object) =>
    app.request(`/api/initiatives/a/playbooks/hyperagentic/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const save = (steps: readonly object[], more: object = {}) =>
    useCases.saveRecord.upsertRecord("plan", { title: "P", steps, ...more });
  const plan = async () => {
    const { data } =
      (await useCases.readContent.getRecord("plan", "default")) ?? {};
    const { steps, archivedSteps } = data as unknown as ExecutablePlan;
    const find = (id: string) =>
      [...steps, ...(archivedSteps ?? [])].find((s) => s.id === id);
    return {
      find,
      steps: steps.map((s) => s.id),
      archived: (archivedSteps ?? []).map((s) => s.id),
    };
  };
  const gap = async (problem: string) => {
    const { pageGrouping } = await useCases.readSnapshot.getSnapshot();
    return pageGrouping?.groups.find((g) => g.id === problem)?.missing?.[0];
  };
  const deleteArchived = async () => {
    const res = await api("DELETE", "plan/archived");
    expect(res.status).toBe(200);
    return ((await res.json()) as { kept: number }).kept;
  };
  return { useCases, dir, api, save, plan, gap, deleteArchived };
}

test("deleting archived steps keeps those of a finished chain until it is in an iteration", async () => {
  const { save, plan, gap, api, deleteArchived } = await setup();
  await save([
    done("a", ["slow"]),
    done("other"),
    step("b", ["loud"], { dependsOn: ["a", "other"] }),
  ]);
  expect(await gap("slow")).toBeUndefined();
  await api("POST", "plan/archive-done");
  expect(await deleteArchived()).toBe(1);
  expect(await gap("slow")).toBeUndefined();
  const kept = await plan();
  expect(kept.archived).toEqual(["a"]);
  expect(kept.find("b")?.dependsOn).toEqual(["a"]);

  await save([step("b", ["loud"], { dependsOn: ["a"] })], {
    archivedSteps: [{ ...kept.find("a"), inIteration: true }],
  });
  expect(await deleteArchived()).toBe(0);
  const after = await plan();
  expect(after.archived).toEqual([]);
  // It can still start.
  expect(after.find("b")?.dependsOn).toEqual([]);
});

test("a new plan keeps the finished steps that it leaves out, and the status of the others", async () => {
  const { save, plan, gap } = await setup();
  await save([done("a", ["slow"]), done("b", ["loud"])]);
  await save([step("b", ["loud"])]);
  const { steps, archived, find } = await plan();
  expect(steps).toEqual(["b"]);
  expect(find("b")?.status).toBe("done");
  expect(archived).toEqual(["a"]);
  expect(await gap("slow")).toBeUndefined();
});

test("the plan cannot be deleted while a page needs its steps", async () => {
  const { useCases, dir, api, save } = await setup();
  await save([done("a", ["slow"])]);
  await serverFor(dir);
  const run = () =>
    runHere([
      ...["hyperagentic", "record", "delete", "plan"],
      ...["--workspace", dir],
    ]);
  const { err, code } = await run();
  expect(code).toBe(1);
  expect(err).toContain("Save a new plan instead");
  const res = await api("DELETE", "records/plan/default");
  expect(res.ok).toBe(false);
  expect(await res.text()).toContain("Save a new plan instead");
  expect(
    await useCases.readContent.getRecord("plan", "default"),
  ).not.toBeNull();

  await save([], {
    archivedSteps: [done("a", ["slow"], { inIteration: true })],
  });
  expect((await run()).code).toBe(0);
  expect(await useCases.readContent.getRecord("plan", "default")).toBeNull();
});

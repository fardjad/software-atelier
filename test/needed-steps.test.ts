/** Finished steps show that the work for a page is done, so they are not lost with a new plan. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/model/plans/index.ts";

import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const dirs: string[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const step = (id: string, carriesOut: readonly string[] = [], more = {}) => ({
  id,
  title: `Step ${id}`,
  carriesOut,
  ...more,
});
const done = (id: string, carriesOut: readonly string[] = [], more = {}) =>
  step(id, carriesOut, { status: "done", ...more });
const review = (id: string, dependsOn: readonly string[], more = {}) => ({
  id,
  title: `Review ${id}`,
  role: "reviewer",
  dependsOn,
  ...more,
});

/** An initiative in which the work for the problem `slow` can be finished. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-needed-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
    { origin: "browser" },
  );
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
      { problem, needsModel: false },
      `chain-${problem}`,
    );
  }
  await useCases.reconcile.markArtifactsReconciled();
  const { app } = await createAtelierAppWithExtensions({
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
    return pageGrouping?.groups.find((g) => g.id === problem)?.gap;
  };
  const deleteArchived = async () => {
    const res = await api("DELETE", "plan/archived");
    expect(res.status).toBe(200);
    return ((await res.json()) as { kept: number }).kept;
  };
  return { useCases, dir, api, save, plan, gap, deleteArchived };
}

describe("deleting archived steps", () => {
  test("keeps those of a finished chain until it is in an iteration", async () => {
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

  test("keeps a review that names no page, and what connects it with the work", async () => {
    const { save, plan, deleteArchived } = await setup();
    const archivedSteps = [
      done("a", ["slow"]),
      done("between", [], { dependsOn: ["a"] }),
      done("beside"),
      review("r", ["between", "beside"], { status: "done" }),
      review("of-nothing", ["beside"], { status: "done" }),
    ];
    await save([step("b")], { archivedSteps });
    expect(await deleteArchived()).toBe(3);
    expect((await plan()).archived).toEqual(["a", "between", "r"]);
    expect((await plan()).find("r")?.dependsOn).toEqual(["between"]);
    // A new plan keeps the same ones.
    await save([step("c")]);
    expect((await plan()).archived).toEqual(["a", "between", "r"]);
  });

  test("a finished step that depends on a deleted one is still the same work", async () => {
    const { save, plan, deleteArchived } = await setup();
    await save([done("b", ["slow"], { dependsOn: ["other"] })], {
      archivedSteps: [done("other")],
    });
    expect(await deleteArchived()).toBe(0);
    expect((await plan()).find("b")).toMatchObject({
      dependsOn: [],
      status: "done",
    });
  });
});

describe("a new plan", () => {
  test("keeps finished steps that it leaves out as archived", async () => {
    for (const more of [{}, { archivedSteps: [] }]) {
      const { save, plan, gap } = await setup();
      await save(
        [
          done("a", ["slow"]),
          done("gone", ["no-page"]),
          step("open", ["slow"]),
        ],
        { archivedSteps: [done("earlier", ["slow"])] },
      );
      await save([step("b", ["loud"])], more);
      const { steps, archived } = await plan();
      expect(steps).toEqual(["b"]);
      expect(archived).toEqual(["earlier", "a"]);
      expect(await gap("slow")).toBeUndefined();
    }
  });

  test("keeps what one of its steps waits for, also from an iteration", async () => {
    const { save, plan, deleteArchived } = await setup();
    const archivedSteps = [
      done("a", ["slow"], { inIteration: true }),
      done("unused", ["slow"], { inIteration: true }),
    ];
    await save([], { archivedSteps });
    await save([step("b", ["loud"], { dependsOn: ["a"] })]);
    expect((await plan()).archived).toEqual(["a"]);
    expect((await plan()).find("a")?.inIteration).toBe(true);
    await deleteArchived();
    expect((await plan()).find("b")?.dependsOn).toEqual([]);
  });

  test("cannot use the id of a finished step for other work", async () => {
    const { save, plan, gap } = await setup();
    const docs = {
      title: "Update the documentation",
      acceptance: ["It is there"],
    };
    await save([done("docs", ["slow"], docs)]);
    const refused = [
      step("docs", ["slow"], { ...docs, title: "Something else" }),
      step("docs", ["slow"], { ...docs, description: "Another one" }),
      step("docs", ["slow"], { ...docs, role: "engineer" }),
      step("docs", ["slow"], { ...docs, acceptance: ["Something else"] }),
      // The same text, but for another problem.
      step("docs", ["loud"], docs),
    ];
    for (const other of refused) {
      await expect(save([other])).rejects.toThrow("Give the new step a new id");
      await expect(save([], { archivedSteps: [other] })).rejects.toThrow(
        "new id",
      );
    }
    expect(await gap("slow")).toBeUndefined();
    // Another page can be added.
    await save([step("docs", ["slow", "loud"], docs)]);
    expect((await plan()).find("docs")).toMatchObject({
      status: "done",
      carriesOut: ["slow", "loud"],
    });
  });

  test("keeps the status of a finished step, unless it sends one", async () => {
    const { save, plan } = await setup();
    await save([done("a", ["slow"], { inIteration: true }), step("b")]);
    await save([step("a", ["slow"]), step("b")]);
    expect((await plan()).find("a")).toMatchObject({
      status: "done",
      inIteration: true,
    });
    expect((await plan()).find("b")?.status).toBe("pending");
    // A review opens it again.
    await save([step("a", ["slow"], { status: "pending" })]);
    expect((await plan()).find("a")?.status).toBe("pending");
    // An unfinished step can be removed.
    await save([]);
    expect((await plan()).archived).toEqual([]);
  });
});

test("the plan cannot be deleted while a page needs its steps", async () => {
  const { useCases, dir, api, save } = await setup();
  await save([done("a", ["slow"])]);
  await webAppFor(dir);
  const run = async () => {
    const child = Bun.spawn(
      [
        ...[process.execPath, "--no-env-file", "--config=/dev/null"],
        ...[join(import.meta.dir, "../src/bin.ts"), "hyperagentic", "record"],
        ...["delete", "plan", "--workspace", dir],
      ],
      { stdout: "ignore", stderr: "pipe" },
    );
    const text = await new Response(child.stderr).text();
    return { text, code: await child.exited };
  };
  const { text, code } = await run();
  expect(code).toBe(1);
  expect(text).toContain("Save a new plan instead");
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

import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { findPage } from "../src/infrastructure/shared/navigation.ts";
import { createAtelierApp } from "../src/infrastructure/web-server/server.ts";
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

/** A finished plan with one step in its archive, and three settled pages. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-iterations-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const page of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.savePage.deletePage(page.slug);
  }
  const add = (
    slug: string,
    pageType: string,
    phase: string,
    body: string,
    more: object = {},
  ) =>
    useCases.savePage.upsertPage({
      slug,
      ...more,
      pageType,
      phase,
      title: slug,
      summary: "",
      body,
    });
  await add("built", "note", "discuss", "It is built.");
  await add("left", "note", "discuss", "See [this](page:built).", {
    dependsOn: ["built"],
    parentSlug: "built",
  });
  await add("the-plan", "executable-plan", "plan", "What to do.");
  const step = (id: string) => ({
    id,
    title: `Step ${id}`,
    status: "done",
    carriesOut: ["built", "left"],
  });
  await useCases.saveRecord.upsertRecord("plan", {
    title: "P",
    steps: [step("b")],
    archivedSteps: [step("a")],
  });
  await useCases.reconcile.markArtifactsReconciled();
  const plan = async () =>
    (await useCases.readContent.getRecord("plan", "default"))
      ?.data as unknown as ExecutablePlan;
  const slugs = async () =>
    (await useCases.readSnapshot.getSnapshot()).pages.map((p) => p.slug).sort();
  return { dir, useCases, events, plan, slugs };
}

test("only the chosen pages go into an iteration, and links still find them", async () => {
  const { useCases, events, dir, plan, slugs } = await setup();
  const { pageStates, initiative } = await useCases.readSnapshot.getSnapshot();
  expect(Object.values(pageStates)).toEqual(["settled", "settled", "settled"]);
  const app = createAtelierApp({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const close = (body: object) =>
    app.request(`/api/initiatives/${initiative.id}/iterations/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  for (const pages of [[], ["built", "typo"]]) {
    expect((await close({ pages })).ok).toBe(false);
  }
  expect(await slugs()).toEqual(["built", "left", "the-plan"]);

  expect((await close({ pages: ["built"], summary: "First" })).ok).toBe(true);
  expect(await slugs()).toEqual(["left", "the-plan"]);
  const [first] = await useCases.readContent.listIterations();
  expect(first?.artifacts?.executedStepTitles).toEqual([]);
  // The page of the plan stays, so its steps do too.
  expect((await plan()).steps).toHaveLength(1);

  const snapshot = await useCases.readSnapshot.getSnapshot();
  expect(snapshot.validation?.issues ?? []).toEqual([]);
  expect(snapshot.drift.driftedCount).toBe(0);
  expect(findPage("built", snapshot)?.view).toEqual({
    kind: "iterations",
    iterationId: first?.id ?? "",
    pageSlug: "built",
  });
});

test("an iteration lists the steps that were archived before, but only once", async () => {
  const { useCases, plan } = await setup();
  const archived = async () => {
    const { steps, archivedSteps } = await plan();
    expect(steps).toEqual([]);
    return archivedSteps?.map((s) => [s.id, s.inIteration, s.planInIteration]);
  };
  // The pages that these steps carried out stay, so they still need them.
  const first = await useCases.closeIteration.closeIteration("First", [
    "the-plan",
  ]);
  expect(first.artifacts?.executedStepTitles).toEqual([]);
  expect(await archived()).toEqual([
    ["a", undefined, true],
    ["b", undefined, true],
  ]);
  const second = await useCases.closeIteration.closeIteration("Second");
  expect(second.artifacts?.executedStepTitles).toEqual(["Step a", "Step b"]);
  expect(await archived()).toEqual([
    ["a", true, true],
    ["b", true, true],
  ]);
});

test("the command keeps the pages that it is told to keep", async () => {
  const { dir, slugs } = await setup();
  await webAppFor(dir);
  const run = async (...args: string[]) => {
    const child = Bun.spawn(
      [
        ...[process.execPath, "--no-env-file", "--config=/dev/null"],
        ...[
          join(import.meta.dir, "../src/bin.ts"),
          "iteration",
          "close",
          ...args,
        ],
        ...["--workspace", dir],
      ],
      { stdout: "ignore", stderr: "pipe" },
    );
    const text = await new Response(child.stderr).text();
    return { text, code: await child.exited };
  };
  const wrong = await run("--keep", "lefft");
  expect(wrong.code).toBe(1);
  expect(wrong.text).toContain('"lefft" is not one of the settled pages');
  expect(await slugs()).toHaveLength(3);
  expect((await run("--keep", "left", "--keep", "the-plan")).code).toBe(0);
  expect(await slugs()).toEqual(["left", "the-plan"]);
});

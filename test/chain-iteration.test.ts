/** Archives whole chains, and checks what leaves with them and what stays. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot, SidebarViewRenderProps } from "../src/client.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { findPage } from "../src/infrastructure/shared/navigation.ts";
import { registerPlaybookClient } from "../src/infrastructure/web-ui/extending/block-registry.ts";
import { CloseIterationDialog } from "../src/infrastructure/web-ui/workspace/CloseIterationDialog.tsx";
import {
  IterationsView,
  isOwnPage,
} from "../src/infrastructure/web-ui/workspace/IterationsView.tsx";
import {
  AtelierSearchIndex,
  buildSearchRecords,
  type Iteration,
  listIterationPages,
  suggestIteration,
} from "../src/model/index.ts";
import { ChainList } from "../src/playbooks/hyperagentic/infrastructure/web-ui/chains/chain-list.tsx";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import {
  artifactsOf,
  chainPages,
  chainsOf,
} from "../src/playbooks/hyperagentic/model/chains/index.ts";
import type {
  ExecutablePlan,
  PlanStep,
} from "../src/playbooks/hyperagentic/model/plans/index.ts";

import {
  EMBEDDED_PLAYBOOK_BUNDLES,
  type PlanMeasure,
} from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const step = (
  id: string,
  carriesOut: readonly string[],
  more: object = {},
) => ({
  ...{ id, title: `Step ${id}`, status: "done", carriesOut },
  ...more,
});
const open = { status: "pending" };

/** The problems `a` and `b`, each with a discussion, and a page for the plan. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-chain-iteration-"));
  dirs.push(dir);
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { origin: "cli" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const page of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.savePage.deletePage(page.slug);
  }
  const page = (
    slug: string,
    phase: string,
    pageType: string,
    dependsOn: readonly string[] = [],
    more: object = {},
  ) =>
    useCases.savePage.upsertPage({
      ...{ slug, phase, pageType, dependsOn },
      ...{ title: `Page ${slug}`, summary: "", body: `About ${slug}` },
      ...more,
    });
  const problem = async (slug: string) => {
    await page(slug, "discover", "problem-brief");
    await useCases.saveRecord.upsertRecord(
      "chains",
      { problem: slug, needsModel: false },
      `chain-${slug}`,
    );
  };
  const decide = (id: string, problems: readonly string[], more: object = {}) =>
    useCases.saveRecord.upsertRecord(
      "decisions",
      {
        ...{ title: `Decision ${id}`, verdict: `Verdict ${id}`, problems },
        ...{ status: "accepted", approval: { kind: "quote", quote: "Yes" } },
        ...more,
      },
      id,
    );
  const plan = (steps: readonly object[], more: object = {}) =>
    useCases.saveRecord.upsertRecord("plan", { title: "P", steps, ...more });
  const savedPlan = async () =>
    (await useCases.readContent.getRecord("plan", "default"))
      ?.data as unknown as ExecutablePlan;
  const chain = async (slug: string) => {
    const found = chainsOf(await useCases.readSnapshot.getSnapshot()).find(
      (c) => c.problem.slug === slug,
    );
    if (!found) throw new Error(`No chain for ${slug}`);
    return {
      pages: chainPages(found).map((p) => p.slug),
      steps: found.steps.map((s) => s.id),
      decisions: found.decisions.map((d) => d.id),
      gap: found.gap?.kind ?? null,
    };
  };
  const slugs = async () =>
    (await useCases.readSnapshot.getSnapshot()).pages.map((p) => p.slug).sort();
  const drifted = async () =>
    (await useCases.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id)
      .sort();
  const states = async () =>
    (await useCases.readSnapshot.getSnapshot()).pageStates;
  const settle = () => useCases.reconcile.markArtifactsReconciled();

  for (const slug of ["a", "b"]) {
    await problem(slug);
    await page(`about-${slug}`, "discuss", "note", [slug]);
    await decide(`d-${slug}`, [slug]);
  }
  await page("the-plan", "plan", "executable-plan");
  await settle();
  return {
    ...{ useCases, page, problem, decide, plan, savedPlan },
    ...{ chain, slugs, drifted, states, settle },
  };
}

/** The same with one discussion for both problems, which also shows a diagram and a question. */
async function shared() {
  const all = await setup();
  const { useCases, page, settle } = all;
  await useCases.savePage.deletePage("about-a");
  await useCases.savePage.deletePage("about-b");
  await useCases.saveRecord.upsertRecord(
    "diagrams",
    { title: "Old", kind: "mermaid", mermaidSource: "graph TD; A-->B" },
    "drawing",
  );
  await useCases.saveRecord.upsertRecord(
    "diagrams",
    { title: "In an option", kind: "mermaid", mermaidSource: "graph TD; C" },
    "option",
  );
  await useCases.saveRecord.upsertRecord(
    "questions",
    {
      title: "Which one?",
      status: "answered",
      options: [{ id: "x", label: "X", diagramId: "option" }],
      answer: {
        ...{ selectedOptionIds: ["x"], freeText: "" },
        answeredAt: "2026-01-01T00:00:00.000Z",
      },
    },
    "which",
  );
  const body =
    "First text\n\n[[hyperagentic:diagram:drawing]]\n\n[[hyperagentic:question:which]]\n";
  await page("both", "discuss", "note", ["a", "b"], { body });
  await settle();
  return all;
}

const shape = (iteration: Iteration | undefined) =>
  iteration
    ? listIterationPages(iteration)
        .map((p) => (p.copy ? `${p.slug} (copy)` : p.slug))
        .sort()
    : [];

describe("closing an iteration", () => {
  test("moves a finished chain, and nothing of the others", async () => {
    const { useCases, plan, savedPlan, slugs, chain, settle } = await setup();
    await plan([
      step("s", ["a"]),
      step("t", ["b"]),
      step("u", ["b"], open),
      step("free", []),
    ]);
    await settle();
    const it = await useCases.closeIteration.closeIteration("First");
    expect(shape(it)).toEqual(["a", "about-a"]);
    expect(artifactsOf(it).chains).toEqual([
      {
        problem: "a",
        pages: ["a", "about-a"],
        decisions: [
          { id: "d-a", title: "Decision d-a", verdict: "Verdict d-a" },
        ],
        steps: [{ id: "s", title: "Step s" }],
      },
    ]);
    expect(await slugs()).toEqual(["about-b", "b", "the-plan"]);
    const { steps, archivedSteps } = await savedPlan();
    expect(steps.map((s) => s.id)).toEqual(["t", "u", "free"]);
    expect(archivedSteps).toMatchObject([{ id: "s", inIteration: true }]);
    expect(archivedSteps?.[0]?.planInIteration).toBeUndefined();
    expect(await chain("b")).toMatchObject({ steps: ["t", "u"] });
    const { records } = await useCases.readSnapshot.getSnapshot();
    expect(records.chains?.map((r) => r.id)).toEqual(["chain-b"]);
  });

  test("moves a chain without work together with its decision", async () => {
    const { useCases, decide, slugs, settle } = await setup();
    await decide("d-a", ["a"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await settle();
    const it = await useCases.closeIteration.closeIteration();
    expect(artifactsOf(it).chains).toMatchObject([
      { problem: "a", decisions: [{ id: "d-a", noWork: true }], steps: [] },
    ]);
    // No page links to the decision.
    expect(it.collections?.decisions).toContain("d-a");
    expect(await slugs()).toEqual(["about-b", "b", "the-plan"]);
  });

  test("adds a page without a chain, also if nothing is settled", async () => {
    const { useCases, page, slugs } = await setup();
    await page("idea", "discuss", "note");
    const snap = await useCases.readSnapshot.getSnapshot();
    expect(suggestIteration(snap, {})).toEqual([]);
    const choice = suggestIteration(snap, { add: ["idea"] });
    expect(
      shape(await useCases.closeIteration.closeIteration("", choice)),
    ).toEqual(["idea"]);
    expect(await slugs()).not.toContain("idea");
    expect(() => suggestIteration(snap, { add: ["about-a"] })).toThrow(
      "cannot be added",
    );
  });

  test("an open question of an archived page reopens no chain", async () => {
    const { useCases, page, decide, chain, settle } = await setup();
    await decide("d-a", ["a"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    for (const id of ["shown", "asked"]) {
      await useCases.saveRecord.upsertRecord(
        "questions",
        { title: `Which ${id}?`, phase: "discover" },
        id,
      );
    }
    await page("idea", "discover", "note", [], {
      body: "An idea\n\n[[hyperagentic:question:shown]]\n",
    });
    const at = "2026-01-01T00:00:00.000Z";
    await useCases.saveRecord.upsertRecord(
      "grillings",
      {
        ...{ page: "idea", title: "Page idea", phase: "discover" },
        ...{ status: "stopped", repeat: false, maxRounds: 1, startedAt: at },
        rounds: [
          {
            ...{ by: "interview", summary: "", found: [], at },
            questions: ["asked"],
          },
        ],
      },
      "grill-idea",
    );
    await settle();
    expect(await chain("a")).toMatchObject({ gap: null });
    const snap = await useCases.readSnapshot.getSnapshot();
    const choice = suggestIteration(snap, { keep: ["a"], add: ["idea"] });
    const it = await useCases.closeIteration.closeIteration("", choice);
    expect([...(artifactsOf(it).openQuestions ?? [])].sort()).toEqual([
      "asked",
      "shown",
    ]);
    expect(await chain("a")).toMatchObject({ gap: null });

    // An archived question can still change, but its id stays taken after it was deleted.
    const save = () =>
      useCases.saveRecord.upsertRecord(
        "questions",
        { id: "asked", title: "Again?", phase: "discover" },
        "asked",
      );
    await save();
    await useCases.saveRecord.deleteRecord("questions", "asked");
    await expect(save()).rejects.toThrow(
      'An iteration already has a question with the id "asked". Choose another one.',
    );
  });

  test("keeps the whole chain of a kept page", async () => {
    const { useCases, plan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"])]);
    await settle();
    const snap = await useCases.readSnapshot.getSnapshot();
    expect([...suggestIteration(snap, { keep: ["about-a"] })].sort()).toEqual([
      "about-b",
      "b",
      "the-plan",
    ]);
  });

  test("refuses pages that are not settled or that an open step names", async () => {
    const { useCases, page, plan, slugs, settle } = await setup();
    await page("idea", "discuss", "note");
    await plan([step("s", ["b"], open), step("i", ["idea"], open)]);
    await settle();
    const before = await slugs();
    for (const pages of [
      ["b", "about-b"],
      ["about-b"],
      ["idea"],
      ["the-plan"],
    ]) {
      await expect(
        useCases.closeIteration.closeIteration("", pages),
      ).rejects.toThrow("Nothing was changed");
    }
    expect(await slugs()).toEqual(before);
  });

  test("refuses only some pages of a chain", async () => {
    const { useCases, plan, slugs, settle } = await setup();
    await plan([step("s", ["a"])]);
    await settle();
    const before = await slugs();
    await expect(
      useCases.closeIteration.closeIteration("", ["about-a"]),
    ).rejects.toThrow("which is not in your choice");
    await expect(
      useCases.closeIteration.closeIteration("", ["a"]),
    ).rejects.toThrow("also belongs to");
    expect(await slugs()).toEqual(before);
  });

  test("a new problem with the slug of an archived one starts empty", async () => {
    const { useCases, problem, page, plan, chain, settle } = await setup();
    await plan([step("s", ["a", "b"]), step("t", ["b"], open)]);
    await settle();
    await useCases.closeIteration.closeIteration();
    await problem("a");
    await page("about-a", "discuss", "note", ["a"]);
    expect(await chain("a")).toMatchObject({ steps: [], decisions: [] });
    expect((await chain("b")).steps).toEqual(["s", "t"]);
  });

  test("a step and a decision of two chains stay with the second", async () => {
    const { useCases, problem, decide, plan, chain, savedPlan, settle } =
      await setup();
    await decide("d-both", ["a", "b"]);
    await plan([step("s", ["a", "b"]), step("t", ["b"], open)]);
    await settle();
    const it = await useCases.closeIteration.closeIteration();
    expect(it.artifacts?.executedStepTitles).toEqual([]);
    expect(artifactsOf(it).chains?.[0]?.steps.map((s) => s.id)).toEqual(["s"]);
    expect((await savedPlan()).steps.map((s) => s.id)).toEqual(["s", "t"]);
    await problem("a");
    expect(await chain("a")).toMatchObject({ steps: [], decisions: [] });
    expect(await chain("b")).toMatchObject({
      steps: ["s", "t"],
      decisions: ["d-b", "d-both"],
    });
  });
});

describe("a discussion of two chains", () => {
  const steps = [step("s", ["a"]), step("t", ["b"], open)];

  test("stays until both are archived, and each iteration has it", async () => {
    const { useCases, plan, slugs, drifted, chain, problem, settle } =
      await shared();
    await plan(steps);
    await settle();
    const first = await useCases.closeIteration.closeIteration();
    expect(shape(first)).toEqual(["a", "both (copy)"]);
    expect(await slugs()).toEqual(["b", "both", "the-plan"]);
    expect(await drifted()).toEqual([]);
    expect((await useCases.readContent.getPage("both"))?.dependsOn).toEqual([
      "b",
    ]);
    const view = async (slug: string) =>
      findPage(slug, await useCases.readSnapshot.getSnapshot())?.view;
    expect(await view("a")).toMatchObject({ iterationId: first.id });
    expect(await view("both")).toEqual({ kind: "page", slug: "both" });
    await problem("a");
    expect((await chain("a")).pages).toEqual(["a"]);
    await useCases.savePage.deletePage("a");
    await useCases.saveRecord.deleteRecord("chains", "chain-a");

    await plan([step("t", ["b"])]);
    await settle();
    const second = await useCases.closeIteration.closeIteration();
    expect(shape(second)).toEqual(["b", "both", "the-plan"]);
    expect(await view("both")).toMatchObject({ iterationId: second.id });
  });

  test("the copy keeps its text, diagrams, and question", async () => {
    const { useCases, plan, page, settle } = await shared();
    await plan(steps);
    await settle();
    const { summary } = await useCases.closeIteration.closeIteration();
    // The copy is a page of the iteration as well.
    expect(summary).toBe("Iteration #1 (2 pages)");
    await page("both", "discuss", "note", ["b"], { body: "Second text" });
    await useCases.saveRecord.upsertRecord(
      "diagrams",
      { title: "New", kind: "mermaid", mermaidSource: "graph TD; Z" },
      "drawing",
    );
    await useCases.saveRecord.deleteRecord("questions", "which");
    await useCases.savePage.deletePage("both");
    const [it] = await useCases.readContent.listIterations();
    if (!it) throw new Error("No iteration");
    const copy = listIterationPages(it).find((p) => p.copy);
    expect(copy?.body).toContain("First text");
    const { diagrams, questions } = artifactsOf(it);
    expect(diagrams?.map((d) => [d.id, d.title])).toEqual([
      ["drawing", "Old"],
      ["option", "In an option"],
    ]);
    expect(questions).toMatchObject([{ id: "which", title: "Which one?" }]);
  });

  test("an open step for it stops only what would take it away", async () => {
    const { useCases, decide, plan, slugs, settle } = await shared();
    await decide("d-a", ["a"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await plan([step("t", ["both"], open)]);
    await settle();
    const it = await useCases.closeIteration.closeIteration();
    expect(shape(it)).toEqual(["a", "both (copy)"]);
    expect(artifactsOf(it).chains?.[0]?.steps).toEqual([]);

    await decide("d-b", ["b"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await settle();
    const before = await slugs();
    await expect(
      useCases.closeIteration.closeIteration("", ["b", "both"]),
    ).rejects.toThrow("Nothing was changed");
    expect(await slugs()).toEqual(before);
  });
});

describe("what an iteration keeps", () => {
  test("a decision stays readable, and its id stays taken", async () => {
    const { useCases, decide, plan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await useCases.closeIteration.closeIteration();
    await decide("d-new", ["b"]);
    await decide("d-a", ["a"], {
      status: "replaced",
      replacement: {
        ...{ by: ["d-new"], reason: "Better" },
        approval: { kind: "quote", quote: "Yes" },
      },
    });
    await useCases.saveRecord.deleteRecord("decisions", "d-a");
    const [it] = await useCases.readContent.listIterations();
    if (!it) throw new Error("No iteration");
    expect(artifactsOf(it).chains?.[0]?.decisions).toEqual([
      { id: "d-a", title: "Decision d-a", verdict: "Verdict d-a" },
    ]);
    await expect(decide("d-a", ["b"])).rejects.toThrow(
      "already has a decision",
    );
  });

  test("a deleted step of an archived chain does not free its id", async () => {
    const { useCases, plan, savedPlan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await useCases.closeIteration.closeIteration();
    await plan([step("t", ["b"], open)], { archivedSteps: [] });
    expect((await savedPlan()).archivedSteps ?? []).toEqual([]);
    await expect(
      plan([step("t", ["b"], open), step("s", ["b"], open)]),
    ).rejects.toThrow("already has a step");
  });

  test("the page of the plan leaves before a finished chain", async () => {
    const { useCases, page, plan, savedPlan, chain, states, settle } =
      await setup();
    const measure: PlanMeasure = {
      id: "speed",
      name: "Speed",
      target: "10 s",
      timeframe: "One week",
    };
    await plan([step("s", ["a"]), step("t", ["b"])], {
      measures: [measure],
    });
    await useCases.saveRecord.upsertRecord(
      "measures",
      {
        id: "speed",
        name: "Speed",
        target: "",
        observed: "Yes",
        status: "met",
      },
      "speed",
    );
    await useCases.saveRecord.upsertRecord("assessment", { summary: "Faster" });
    await settle();
    const first = await useCases.closeIteration.closeIteration("", [
      "the-plan",
    ]);
    expect(artifactsOf(first)).toMatchObject({
      measures: ["speed"],
      assessment: { summary: "Faster" },
    });
    expect(await chain("a")).toMatchObject({ steps: ["s"], gap: null });

    const second = await useCases.closeIteration.closeIteration("", [
      "a",
      "about-a",
    ]);
    expect(second.artifacts?.executedStepTitles).toEqual(["Step s"]);
    expect(artifactsOf(second).chains?.[0]?.steps).toHaveLength(1);

    const warnings = async () =>
      (await useCases.validate.validateInitiative()).issues
        .map((i) => i.code)
        .filter((c) => c === "plan-measure-id-reused");
    expect(await warnings()).toEqual([]);
    await page("the-plan", "plan", "executable-plan");
    const archivedSteps = (await savedPlan()).archivedSteps ?? [];
    await plan([], { archivedSteps });
    await settle();
    expect((await states())["the-plan"]).toBe("open");
    await plan([step("new", ["b"], open)], {
      archivedSteps,
      measures: [{ id: "speed", name: "Speed" }],
    });
    expect(await warnings()).toEqual(["plan-measure-id-reused"]);
  });

  test("search finds the Impact summary archived with an iteration", async () => {
    const { useCases, plan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    const summary = "Reconciliation now takes seconds.";
    await useCases.saveRecord.upsertRecord("assessment", { summary });
    await settle();
    const iteration = await useCases.closeIteration.closeIteration();
    await useCases.saveRecord.upsertRecord("assessment", {
      summary: "The live summary changed.",
    });

    const filter = { kinds: ["iteration"] };
    const expected = [
      {
        title: "Iteration #1 · Atelier Impact",
        snippet: summary,
        path: `iterations/${iteration.id}/impact`,
        anchorId: iteration.id,
      },
    ];
    expect(
      (await useCases.search.search("reconciliation", filter)).hits,
    ).toMatchObject(expected);

    // The browser has collection metadata, not the server's collection specifications.
    const { collections: _, ...snapshot }: ClientSnapshot = JSON.parse(
      JSON.stringify(await useCases.readSnapshot.getSnapshot()),
    );
    const index = new AtelierSearchIndex(
      buildSearchRecords({
        initiative: { ...snapshot, initiativeId: snapshot.initiative.id },
      }),
    );
    expect(index.search("reconciliation", filter)).toMatchObject(expected);
  });

  test("a chain leaves before the page of the plan", async () => {
    const { useCases, page, plan, savedPlan, states, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"])]);
    await settle();
    await useCases.closeIteration.closeIteration("", ["a", "about-a"]);
    expect((await states())["the-plan"]).toBe("settled");
    await useCases.closeIteration.closeIteration();
    const saved = await savedPlan();
    const flags = (s: PlanStep) => [s.id, s.inIteration, s.planInIteration];
    expect(saved.archivedSteps?.map(flags)).toEqual([
      ["s", true, true],
      ["t", true, true],
    ]);
    await page("the-plan", "plan", "executable-plan");
    await settle();
    expect((await states())["the-plan"]).toBe("open");
  });

  test("an old step does not settle a new page with the same slug", async () => {
    const { useCases, page, plan, states, settle } = await setup();
    await page("idea", "discuss", "note");
    await page("second", "discuss", "note");
    await plan([step("s", ["idea", "second"]), step("t", ["b"], open)]);
    await settle();
    const it = await useCases.closeIteration.closeIteration("", ["idea"]);
    expect(artifactsOf(it).pageSteps).toEqual({ idea: ["s"] });
    await page("idea", "discuss", "note");
    await settle();
    expect(await states()).toMatchObject({ idea: "open", second: "settled" });
  });
});

describe("the pages that stay", () => {
  test("a note about the plan drifts only for its own reasons", async () => {
    for (const wasDrifted of [false, true]) {
      const { useCases, page, plan, drifted, settle } = await setup();
      await page("on-plan", "plan", "note", ["record:plan:default"]);
      const steps = [step("s", ["a"]), step("t", ["b"], open)];
      await plan(steps);
      await settle();
      if (wasDrifted) await plan(steps, { intent: "Something else" });
      const before = await drifted();
      expect(before.includes("page:on-plan")).toBe(wasDrifted);
      await useCases.closeIteration.closeIteration("", ["a", "about-a"]);
      expect(await drifted()).toEqual(before);
    }
  });

  test("a page loses an archived parent", async () => {
    const { useCases, page, plan, settle } = await setup();
    await page("child", "discuss", "note", ["about-a"], {
      parentSlug: "about-a",
    });
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await useCases.closeIteration.closeIteration();
    await page("about-a", "discuss", "note");
    const child = await useCases.readContent.getPage("child");
    expect(child?.parentSlug).toBeUndefined();
    expect(child?.dependsOn ?? []).toEqual([]);
  });
});

describe("the browser", () => {
  registerPlaybookClient(
    { id: "hyperagentic", playbookId: "hyperagentic" },
    HYPERAGENTIC_CLIENT,
  );
  type Setup = Awaited<ReturnType<typeof setup>>;
  const snapshotOf = async ({ useCases }: Setup) =>
    (await useCases.readSnapshot.getSnapshot()) as unknown as ClientSnapshot;
  const dialog = (snapshot: ClientSnapshot) =>
    renderToStaticMarkup(
      createElement(CloseIterationDialog, {
        candidates: snapshot,
        playbook: snapshot.playbook,
        onCancel: () => {},
        onConfirm: async () => {},
      }),
    );
  const view = (snapshot: ClientSnapshot, more: object = {}) =>
    renderToStaticMarkup(
      createElement(IterationsView, {
        ...{ snapshot, iterations: snapshot.iterations },
        ...{ records: snapshot.records, playbook: snapshot.playbook },
        onOpenPage: () => {},
        ...more,
      }),
    );

  test("the dialog has whole chains, single pages, and pages to add", async () => {
    const all = await shared();
    await all.page("idea", "discuss", "note");
    await all.plan([step("s", ["a"]), step("t", ["b"], open)]);
    await all.settle();
    const html = dialog(await snapshotOf(all));
    expect(html).toContain("By problem");
    expect(html).toContain("Page a");
    expect(html).toContain("stays for &quot;Page b&quot;");
    expect(html).toContain("Other pages (1)");
    expect(html).toContain("Page idea");
    // The problem moves, its discussion stays, the iteration gets a copy of it, and nothing is
    // added yet. The button counts like the result does.
    expect(html).toMatch(/Close with 2(<!-- -->| )*pages/);
    const { summary } = await all.useCases.closeIteration.closeIteration();
    expect(summary).toBe("Iteration #1 (2 pages)");
  });

  test("without groups, the dialog has only the settled pages", async () => {
    const all = await setup();
    await all.plan([step("s", ["a"]), step("t", ["b"], open)]);
    await all.settle();
    const html = dialog({
      ...(await snapshotOf(all)),
      pageGrouping: null,
      addablePages: [],
    });
    expect(html).not.toContain("By problem");
    expect(html).not.toContain("Other pages");
    expect(html).not.toContain("belong together");
    expect(html).toContain("Page a");
    expect(html).toContain("Page about-a");
  });

  test("a finished chain can be archived from the list", async () => {
    const all = await setup();
    await all.plan([step("s", ["a"]), step("t", ["b"], open)]);
    await all.settle();
    const snapshot = await snapshotOf(all);
    const list = (more: object) =>
      renderToStaticMarkup(
        createElement(ChainList, {
          ...{ snapshot, onReload: () => {} },
          ...more,
        } as unknown as SidebarViewRenderProps),
      );
    expect(
      list({ onCloseIteration: () => {} }).split("Archive it"),
    ).toHaveLength(2);
    // A website that nobody can change has no dialog.
    expect(list({})).not.toContain("Archive it");
  });

  test("an iteration shows its chains, also after their records changed", async () => {
    const all = await shared();
    const { useCases, plan, settle, decide, page } = all;
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    const { id } = await useCases.closeIteration.closeIteration();
    await plan([step("t", ["b"], open)], { archivedSteps: [] });
    await useCases.saveRecord.deleteRecord("decisions", "d-a");
    await decide("d-b", ["b"], { title: "Another title" });
    await useCases.saveRecord.deleteRecord("questions", "which");
    await page("both", "discuss", "note", ["b"], { body: "Second text" });

    const snapshot = await snapshotOf(all);
    const html = view(snapshot);
    expect(html).toContain("Step s");
    expect(html).toContain("Decision d-a");
    expect(html).toContain("deleted since");
    expect(html).toContain("copy, the page stayed in its phase");

    const copy = view(snapshot, {
      ...{ selectedIterationId: id, selectedPageSlug: "both" },
    });
    expect(copy).toContain("First text");
    expect(copy).toContain("Which one?");
    expect(copy).toContain("Open the current page");
    const moved = view(snapshot, {
      ...{ selectedIterationId: id, selectedPageSlug: "a" },
    });
    expect(moved).not.toContain("iteration-copy-note");
    const [it] = snapshot.iterations;
    if (!it) throw new Error("No iteration");
    expect([isOwnPage(it, "a"), isOwnPage(it, "both")]).toEqual([true, false]);
  });

  test("an open question in a copy cannot be answered", async () => {
    const all = await shared();
    const question = {
      ...{ title: "Still open?", options: [{ id: "x", label: "X" }] },
    };
    await all.useCases.saveRecord.upsertRecord("questions", question, "later");
    await all.page("both", "discuss", "note", ["a", "b"], {
      body: "[[hyperagentic:question:later]]",
    });
    await all.decide("d-a", ["a"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await all.settle();
    const snapshot = await snapshotOf(all);
    const [found] = snapshot.records.questions ?? [];
    if (!found) throw new Error("No question");
    const iteration = {
      ...{ id: "i", number: 1, closedAt: "2026-01-01T00:00:00.000Z" },
      summary: "",
      pagesByPhase: {
        discuss: snapshot.pages
          .filter((p) => p.slug === "both")
          .map((p) => ({ ...p, copy: true as const })),
      },
      artifacts: {
        questions: (snapshot.records.questions ?? []).map((r) => ({
          ...r.data,
          id: r.id,
        })),
      },
    } as unknown as Iteration;
    const html = view(
      { ...snapshot, iterations: [iteration] },
      { selectedIterationId: "i", selectedPageSlug: "both" },
    );
    expect(html).toContain("Still open?");
    expect(html).toContain("not answered yet");
    expect(html).not.toContain("<input");
  });
});

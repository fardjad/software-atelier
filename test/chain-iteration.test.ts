/** Archives whole chains, and checks what leaves with them and what stays. */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot } from "../src/client.ts";
import { findPage } from "../src/infrastructure/shared/navigation.ts";
import { registerPlaybookClient } from "../src/infrastructure/web-ui/extending/block-registry.ts";
import { isOwnPage } from "../src/infrastructure/web-ui/workspace/ArchivedPage.tsx";
import { IterationsView } from "../src/infrastructure/web-ui/workspace/IterationsView.tsx";
import {
  AtelierSearchIndex,
  buildSearchRecords,
  type Iteration,
  listIterationPages,
  suggestIteration,
} from "../src/model/index.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import { artifactsOf } from "../src/playbooks/hyperagentic/model/chains/index.ts";
import type { PlanStep } from "../src/playbooks/hyperagentic/model/plans/index.ts";

import {
  measuredOnce,
  open,
  setup,
  shape,
  shared,
  step,
} from "./support/chains.ts";
import { moveTime } from "./support/clock.ts";

describe("archiving", () => {
  test("moves a finished chain, and nothing of the others", async () => {
    const { useCases, plan, savedPlan, slugs, chain, settle } = await setup();
    await plan([
      step("s", ["a"]),
      step("t", ["b"]),
      step("u", ["b"], open),
      step("free", []),
    ]);
    await settle();
    const it = await useCases.archive.archive({ summary: "First" });
    expect(shape(it)).toEqual(["a", "about-a"]);
    expect(artifactsOf(it).chains).toEqual([
      {
        problem: "a",
        pages: ["a", "about-a"],
        decisions: [
          { id: "d-a", title: "Decision d-a", verdict: "Verdict d-a" },
        ],
        steps: [{ id: "s", title: "Step s" }],
        ...{ needsModel: false, needsImpact: false },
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
    const it = await useCases.archive.archive();
    expect(artifactsOf(it).chains).toMatchObject([
      { problem: "a", decisions: [{ id: "d-a", noWork: true }], steps: [] },
    ]);
    // No page links to the decision.
    expect(it.collections?.decisions).toContain("d-a");
    expect(await slugs()).toEqual(["about-b", "b", "the-plan"]);
  });

  test("takes a page without a chain and without a reason, also if nothing is settled", async () => {
    const { useCases, page, slugs } = await setup();
    await page("idea", "discuss", "note");
    const snap = await useCases.readSnapshot.getSnapshot();
    expect(suggestIteration(snap)).toEqual([]);
    expect(shape(await useCases.archive.archive({ pages: ["idea"] }))).toEqual([
      "idea",
    ]);
    expect(await slugs()).not.toContain("idea");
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
    const it = await useCases.archive.archive({ pages: ["idea"] });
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

  test("a step and a decision of two chains stay with the second", async () => {
    const { useCases, page, problem, decide, plan, chain, savedPlan, settle } =
      await setup();
    await decide("d-both", ["a", "b"]);
    await plan([step("s", ["a", "b"]), step("t", ["b"], open)]);
    await settle();
    const it = await useCases.archive.archive();
    expect(it.artifacts?.executedStepTitles).toEqual([]);
    expect(artifactsOf(it).chains?.[0]?.steps.map((s) => s.id)).toEqual(["s"]);
    expect((await savedPlan()).steps.map((s) => s.id)).toEqual(["s", "t"]);
    // A new problem with the slug of the archived one starts empty.
    await problem("a");
    await page("about-a", "discuss", "note", ["a"]);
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
    const first = await useCases.archive.archive();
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
    await useCases.deletePages.deletePages({ pages: ["a"] });
    await useCases.saveRecord.deleteRecord("chains", "chain-a");

    await plan([step("t", ["b"])]);
    await settle();
    const second = await useCases.archive.archive();
    expect(shape(second)).toEqual(["b", "both", "the-plan"]);
    expect(await view("both")).toMatchObject({ iterationId: second.id });
  });

  test("the copy keeps its text, diagrams, and question", async () => {
    const { useCases, plan, page, settle } = await shared();
    await plan(steps);
    await settle();
    const { summary } = await useCases.archive.archive();
    // The copy is a page of the iteration as well.
    expect(summary).toBe("Iteration #1 (2 pages)");
    await page("both", "discuss", "note", ["b"], { body: "Second text" });
    await useCases.saveRecord.upsertRecord(
      "diagrams",
      { title: "New", kind: "mermaid", mermaidSource: "graph TD; Z" },
      "drawing",
    );
    await useCases.saveRecord.deleteRecord("questions", "which");
    await useCases.deletePages.deletePages({ pages: ["both"] });
    const [it] = await useCases.readContent.listIterations();
    if (!it) throw new Error("No iteration");
    const copy = listIterationPages(it).find((p) => p.slug === "both");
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
    const it = await useCases.archive.archive();
    expect(shape(it)).toEqual(["a", "both (copy)"]);
    expect(artifactsOf(it).chains?.[0]?.steps).toEqual([]);

    await decide("d-b", ["b"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await settle();
    const before = await slugs();
    await expect(
      useCases.archive.archive({ pages: ["b", "both"] }),
    ).rejects.toThrow("Nothing was changed");
    expect(await slugs()).toEqual(before);
  });
});

describe("what an iteration keeps", () => {
  test("a decision stays readable, and its id stays taken", async () => {
    const { useCases, decide, plan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await useCases.archive.archive();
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
    await useCases.archive.archive();
    await plan([step("t", ["b"], open)], { archivedSteps: [] });
    expect((await savedPlan()).archivedSteps ?? []).toEqual([]);
    await expect(
      plan([step("t", ["b"], open), step("s", ["b"], open)]),
    ).rejects.toThrow("already has a step");
  });

  test("the page of the plan leaves before a finished chain", async () => {
    const { useCases, page, plan, savedPlan, chain, states, settle } =
      await setup();
    await plan([step("s", ["a"]), step("t", ["b"])]);
    await settle();
    await useCases.archive.archive({ pages: ["the-plan"] });
    expect(await chain("a")).toMatchObject({ steps: ["s"], gap: null });

    const second = await useCases.archive.archive({ pages: ["a", "about-a"] });
    expect(second.artifacts?.executedStepTitles).toEqual(["Step s"]);
    expect(artifactsOf(second).chains?.[0]?.steps).toHaveLength(1);

    await page("the-plan", "plan", "executable-plan");
    const archivedSteps = (await savedPlan()).archivedSteps ?? [];
    await plan([], { archivedSteps });
    await settle();
    expect((await states())["the-plan"]).toBe("open");
  });

  test("the report of an earlier plan stays out", async () => {
    const { useCases, plan, savedPlan, settle } = await setup();
    const upsertRecord = (collection: string, data: object) =>
      useCases.saveRecord.upsertRecord(collection, data as never);
    const close = async () => artifactsOf(await useCases.archive.archive());
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await upsertRecord("report", { status: "passed", summary: "Built" });
    await settle();
    moveTime(1000);
    expect(await close()).toMatchObject({ reportSummary: "Built" });

    moveTime(1000);
    const { archivedSteps = [] } = await savedPlan();
    await plan([step("t", ["b"])], { archivedSteps });
    await upsertRecord("report", { status: "passed", summary: "Built b" });
    await settle();
    const second = await close();
    expect(second).toMatchObject({ reportSummary: "Built b" });
  });

  test("the measures of an impact page go with it, and the search finds them", async () => {
    const { useCases, page, plan, chain, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await page("faster", "impact", "impact", ["a"]);
    await useCases.saveRecord.upsertRecord("measures", {
      ...{ id: "speed", page: "faster", name: "Speed" },
      ...measuredOnce("Reconciliation now takes seconds."),
    });
    await settle();
    expect((await chain("a")).gap).toBeNull();
    const iteration = await useCases.archive.archive();
    expect(artifactsOf(iteration).measures).toMatchObject([
      { id: "speed", results: [{ met: true }] },
    ]);
    const { records } = await useCases.readSnapshot.getSnapshot();
    expect(records.measures ?? []).toEqual([]);

    const filter = { kinds: ["iteration"] };
    const expected = [
      {
        title: "Iteration #1 · Speed",
        path: `iterations/${iteration.id}/measure-speed`,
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
    await useCases.archive.archive({ pages: ["a", "about-a"] });
    expect((await states())["the-plan"]).toBe("settled");
    await useCases.archive.archive();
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
    const it = await useCases.archive.archive({ pages: ["idea"] });
    expect(artifactsOf(it).pageSteps).toEqual({ idea: ["s"] });
    await page("idea", "discuss", "note");
    await settle();
    expect(await states()).toMatchObject({ idea: "open", second: "settled" });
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
  const view = (snapshot: ClientSnapshot, more: object = {}) =>
    renderToStaticMarkup(
      createElement(IterationsView, {
        ...{ snapshot, iterations: snapshot.iterations },
        ...{ records: snapshot.records, playbook: snapshot.playbook },
        onOpenPage: () => {},
        ...more,
      }),
    );

  test("an iteration shows its chains, also after their records changed", async () => {
    const all = await shared();
    const { useCases, plan, settle, decide, page } = all;
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    const { id } = await useCases.archive.archive();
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

/** Archives whole chains, and checks what leaves with them and what stays. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "./infrastructure/persistence/filesystem-repository.ts";
import { findPage } from "./infrastructure/web/client/navigation.ts";
import {
  type Iteration,
  listIterationPages,
  suggestIteration,
} from "./model/index.ts";
import {
  artifactsOf,
  chainPages,
  chainsOf,
} from "./playbooks/hyperagentic/chains.ts";
import type {
  ExecutablePlan,
  PlanStep,
} from "./playbooks/hyperagentic/schemas.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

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
  const service = new AtelierService(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { playbooks: EMBEDDED_PLAYBOOK_BUNDLES, origin: "cli" },
  );
  await service.createInitiative({ title: "A" });
  for (const page of (await service.getSnapshot()).pages) {
    await service.deletePage(page.slug);
  }
  const page = (
    slug: string,
    phase: string,
    pageType: string,
    dependsOn: readonly string[] = [],
    more: object = {},
  ) =>
    service.upsertPage({
      ...{ slug, phase, pageType, dependsOn },
      ...{ title: `Page ${slug}`, summary: "", body: `About ${slug}` },
      ...more,
    });
  const problem = async (slug: string) => {
    await page(slug, "discover", "problem-brief");
    await service.upsertRecord(
      "chains",
      { problem: slug, needsModel: false },
      `chain-${slug}`,
    );
  };
  const decide = (id: string, problems: readonly string[], more: object = {}) =>
    service.upsertRecord(
      "decisions",
      {
        ...{ title: `Decision ${id}`, verdict: `Verdict ${id}`, problems },
        ...{ status: "accepted", approval: { kind: "quote", quote: "Yes" } },
        ...more,
      },
      id,
    );
  const plan = (steps: readonly object[], more: object = {}) =>
    service.upsertRecord("plan", { title: "P", steps, ...more });
  const savedPlan = async () =>
    (await service.getRecord("plan", "default"))
      ?.data as unknown as ExecutablePlan;
  const chain = async (slug: string) => {
    const found = chainsOf(await service.getSnapshot()).find(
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
    (await service.getSnapshot()).pages.map((p) => p.slug).sort();
  const drifted = async () =>
    (await service.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id)
      .sort();
  const states = async () => (await service.getSnapshot()).pageStates;
  const settle = () => service.markArtifactsReconciled();

  for (const slug of ["a", "b"]) {
    await problem(slug);
    await page(`about-${slug}`, "discuss", "note", [slug]);
    await decide(`d-${slug}`, [slug]);
  }
  await page("the-plan", "plan", "executable-plan");
  await settle();
  return {
    ...{ service, page, problem, decide, plan, savedPlan },
    ...{ chain, slugs, drifted, states, settle },
  };
}

/** The same with one discussion for both problems, which also shows a diagram and a question. */
async function shared() {
  const all = await setup();
  const { service, page, settle } = all;
  await service.deletePage("about-a");
  await service.deletePage("about-b");
  await service.upsertRecord(
    "diagrams",
    { title: "Old", kind: "mermaid", mermaidSource: "graph TD; A-->B" },
    "drawing",
  );
  await service.upsertRecord(
    "diagrams",
    { title: "In an option", kind: "mermaid", mermaidSource: "graph TD; C" },
    "option",
  );
  await service.upsertRecord(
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
    const { service, plan, savedPlan, slugs, chain, settle } = await setup();
    await plan([
      step("s", ["a"]),
      step("t", ["b"]),
      step("u", ["b"], open),
      step("free", []),
    ]);
    await settle();
    const it = await service.closeIteration("First");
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
    const { records } = await service.getSnapshot();
    expect(records.chains?.map((r) => r.id)).toEqual(["chain-b"]);
  });

  test("moves a chain without work together with its decision", async () => {
    const { service, decide, slugs, settle } = await setup();
    await decide("d-a", ["a"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await settle();
    const it = await service.closeIteration();
    expect(artifactsOf(it).chains).toMatchObject([
      { problem: "a", decisions: [{ id: "d-a", noWork: true }], steps: [] },
    ]);
    // No page links to the decision.
    expect(it.collections?.decisions).toContain("d-a");
    expect(await slugs()).toEqual(["about-b", "b", "the-plan"]);
  });

  test("adds a page without a chain, also if nothing is settled", async () => {
    const { service, page, slugs } = await setup();
    await page("idea", "discuss", "note");
    const snap = await service.getSnapshot();
    expect(suggestIteration(snap, {})).toEqual([]);
    const choice = suggestIteration(snap, { add: ["idea"] });
    expect(shape(await service.closeIteration("", choice))).toEqual(["idea"]);
    expect(await slugs()).not.toContain("idea");
    expect(() => suggestIteration(snap, { add: ["about-a"] })).toThrow(
      "cannot be added",
    );
  });

  test("keeps the whole chain of a kept page", async () => {
    const { service, plan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"])]);
    await settle();
    const snap = await service.getSnapshot();
    expect([...suggestIteration(snap, { keep: ["about-a"] })].sort()).toEqual([
      "about-b",
      "b",
      "the-plan",
    ]);
  });

  test("refuses pages that are not settled or that an open step names", async () => {
    const { service, page, plan, slugs, settle } = await setup();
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
      await expect(service.closeIteration("", pages)).rejects.toThrow(
        "Nothing was changed",
      );
    }
    expect(await slugs()).toEqual(before);
  });

  test("refuses only some pages of a chain", async () => {
    const { service, plan, slugs, settle } = await setup();
    await plan([step("s", ["a"])]);
    await settle();
    const before = await slugs();
    await expect(service.closeIteration("", ["about-a"])).rejects.toThrow(
      "which is not in your choice",
    );
    await expect(service.closeIteration("", ["a"])).rejects.toThrow(
      "also belongs to",
    );
    expect(await slugs()).toEqual(before);
  });

  test("a new problem with the slug of an archived one starts empty", async () => {
    const { service, problem, page, plan, chain, settle } = await setup();
    await plan([step("s", ["a", "b"]), step("t", ["b"], open)]);
    await settle();
    await service.closeIteration();
    await problem("a");
    await page("about-a", "discuss", "note", ["a"]);
    expect(await chain("a")).toMatchObject({ steps: [], decisions: [] });
    expect((await chain("b")).steps).toEqual(["s", "t"]);
  });

  test("a step and a decision of two chains stay with the second", async () => {
    const { service, problem, decide, plan, chain, savedPlan, settle } =
      await setup();
    await decide("d-both", ["a", "b"]);
    await plan([step("s", ["a", "b"]), step("t", ["b"], open)]);
    await settle();
    const it = await service.closeIteration();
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
    const { service, plan, slugs, drifted, chain, problem, settle } =
      await shared();
    await plan(steps);
    await settle();
    const first = await service.closeIteration();
    expect(shape(first)).toEqual(["a", "both (copy)"]);
    expect(await slugs()).toEqual(["b", "both", "the-plan"]);
    expect(await drifted()).toEqual([]);
    expect((await service.getPage("both"))?.dependsOn).toEqual(["b"]);
    const view = async (slug: string) =>
      findPage(slug, await service.getSnapshot())?.view;
    expect(await view("a")).toMatchObject({ iterationId: first.id });
    expect(await view("both")).toEqual({ kind: "page", slug: "both" });
    await problem("a");
    expect((await chain("a")).pages).toEqual(["a"]);
    await service.deletePage("a");
    await service.deleteRecord("chains", "chain-a");

    await plan([step("t", ["b"])]);
    await settle();
    const second = await service.closeIteration();
    expect(shape(second)).toEqual(["b", "both", "the-plan"]);
    expect(await view("both")).toMatchObject({ iterationId: second.id });
  });

  test("the copy keeps its text, diagrams, and question", async () => {
    const { service, plan, page, settle } = await shared();
    await plan(steps);
    await settle();
    await service.closeIteration();
    await page("both", "discuss", "note", ["b"], { body: "Second text" });
    await service.upsertRecord(
      "diagrams",
      { title: "New", kind: "mermaid", mermaidSource: "graph TD; Z" },
      "drawing",
    );
    await service.deleteRecord("questions", "which");
    await service.deletePage("both");
    const [it] = await service.listIterations();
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
    const { service, decide, plan, slugs, settle } = await shared();
    await decide("d-a", ["a"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await plan([step("t", ["both"], open)]);
    await settle();
    const it = await service.closeIteration();
    expect(shape(it)).toEqual(["a", "both (copy)"]);
    expect(artifactsOf(it).chains?.[0]?.steps).toEqual([]);

    await decide("d-b", ["b"], {
      noWork: true,
      noWorkApproval: { kind: "quote", quote: "Leave it" },
    });
    await settle();
    const before = await slugs();
    await expect(service.closeIteration("", ["b", "both"])).rejects.toThrow(
      "Nothing was changed",
    );
    expect(await slugs()).toEqual(before);
  });
});

describe("what an iteration keeps", () => {
  test("a decision stays readable, and its id stays taken", async () => {
    const { service, decide, plan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await service.closeIteration();
    await decide("d-new", ["b"]);
    await decide("d-a", ["a"], {
      status: "replaced",
      replacement: {
        ...{ by: ["d-new"], reason: "Better" },
        approval: { kind: "quote", quote: "Yes" },
      },
    });
    await service.deleteRecord("decisions", "d-a");
    const [it] = await service.listIterations();
    if (!it) throw new Error("No iteration");
    expect(artifactsOf(it).chains?.[0]?.decisions).toEqual([
      { id: "d-a", title: "Decision d-a", verdict: "Verdict d-a" },
    ]);
    await expect(decide("d-a", ["b"])).rejects.toThrow(
      "already has a decision",
    );
  });

  test("a deleted step of an archived chain does not free its id", async () => {
    const { service, plan, savedPlan, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await service.closeIteration();
    await plan([step("t", ["b"], open)], { archivedSteps: [] });
    expect((await savedPlan()).archivedSteps ?? []).toEqual([]);
    await expect(
      plan([step("t", ["b"], open), step("s", ["b"], open)]),
    ).rejects.toThrow("already has a step");
  });

  test("the page of the plan leaves before a finished chain", async () => {
    const { service, page, plan, savedPlan, chain, states, settle } =
      await setup();
    await plan([step("s", ["a"]), step("t", ["b"])], {
      measures: [{ id: "speed", name: "Speed" }],
    });
    await service.saveImpact({
      summary: "",
      recordedMeasures: [
        {
          ...{ id: "speed", name: "Speed", target: "", observed: "Yes" },
          status: "met",
        },
      ],
    });
    await settle();
    const first = await service.closeIteration("", ["the-plan"]);
    expect(artifactsOf(first)).toMatchObject({ measures: ["speed"] });
    expect(await chain("a")).toMatchObject({ steps: ["s"], gap: null });

    const second = await service.closeIteration("", ["a", "about-a"]);
    expect(second.artifacts?.executedStepTitles).toEqual(["Step s"]);
    expect(artifactsOf(second).chains?.[0]?.steps).toHaveLength(1);

    const warnings = async () =>
      (await service.validateInitiative()).issues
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

  test("a chain leaves before the page of the plan", async () => {
    const { service, page, plan, savedPlan, states, settle } = await setup();
    await plan([step("s", ["a"]), step("t", ["b"])]);
    await settle();
    await service.closeIteration("", ["a", "about-a"]);
    expect((await states())["the-plan"]).toBe("settled");
    await service.closeIteration();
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
    const { service, page, plan, states, settle } = await setup();
    await page("idea", "discuss", "note");
    await page("second", "discuss", "note");
    await plan([step("s", ["idea", "second"]), step("t", ["b"], open)]);
    await settle();
    const it = await service.closeIteration("", ["idea"]);
    expect(artifactsOf(it).pageSteps).toEqual({ idea: ["s"] });
    await page("idea", "discuss", "note");
    await settle();
    expect(await states()).toMatchObject({ idea: "open", second: "settled" });
  });
});

describe("the pages that stay", () => {
  test("a note about the plan drifts only for its own reasons", async () => {
    for (const wasDrifted of [false, true]) {
      const { service, page, plan, drifted, settle } = await setup();
      await page("on-plan", "plan", "note", ["record:plan:default"]);
      const steps = [step("s", ["a"]), step("t", ["b"], open)];
      await plan(steps);
      await settle();
      if (wasDrifted) await plan(steps, { intent: "Something else" });
      const before = await drifted();
      expect(before.includes("page:on-plan")).toBe(wasDrifted);
      await service.closeIteration("", ["a", "about-a"]);
      expect(await drifted()).toEqual(before);
    }
  });

  test("a page loses an archived parent", async () => {
    const { service, page, plan, settle } = await setup();
    await page("child", "discuss", "note", ["about-a"], {
      parentSlug: "about-a",
    });
    await plan([step("s", ["a"]), step("t", ["b"], open)]);
    await settle();
    await service.closeIteration();
    await page("about-a", "discuss", "note");
    const child = await service.getPage("child");
    expect(child?.parentSlug).toBeUndefined();
    expect(child?.dependsOn ?? []).toEqual([]);
  });
});

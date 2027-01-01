/** What can be archived, what it needs for that, and what the iteration has afterwards. */
import { describe, expect, test } from "bun:test";
import type { NewTask } from "../src/model/index.ts";
import { whatWaits } from "../src/playbooks/hyperagentic/application/chains/index.ts";
import { questionsView } from "../src/playbooks/hyperagentic/infrastructure/web-ui/decisions/questions.tsx";
import {
  archivedPlanWork,
  artifactsOf,
  chainsOf,
} from "../src/playbooks/hyperagentic/model/chains/index.ts";
import {
  dependenciesOf,
  withoutArchivedSteps,
} from "../src/playbooks/hyperagentic/model/plans/index.ts";
import {
  measuredOnce,
  open,
  setup,
  shape,
  shared,
  step,
} from "./support/chains.ts";

type Setup = Awaited<ReturnType<typeof setup>>;

const basis = { kind: "quote", quote: "We drop it" };
const reasons = { a: "We solved it in another way" };
/** Archives the chain of the problem `a`, which is not ready. */
const drop = { pages: ["a"], reasons, basis };

const snapshotOf = ({ useCases }: Setup) => useCases.readSnapshot.getSnapshot();

/** The pages, the plan, and the iterations, to see that nothing was changed. */
async function everything(all: Setup) {
  const { pages, records, iterations } = await snapshotOf(all);
  return structuredClone({ pages, records, iterations });
}

/** Expects that this is refused with the text, and that nothing is changed. */
async function refuses(
  all: Setup,
  input: Parameters<Setup["useCases"]["archive"]["archive"]>[0],
  ...texts: readonly string[]
) {
  const before = await everything(all);
  const error = await all.useCases.archive.archive(input).then(
    () => new Error("It was archived"),
    (err: Error) => err,
  );
  for (const text of texts) expect(error.message).toContain(text);
  expect(await everything(all)).toEqual(before);
}

describe("something that is not ready", () => {
  test("needs a reason for each chain, and the refusal names all of them", async () => {
    const all = await setup();
    await all.plan([step("s", ["a"], open)]);
    await refuses(
      all,
      { pages: ["a", "b"], basis },
      '- a ("Page a"): 0 of 1 step done',
      '- b ("Page b"): No steps in the plan yet',
    );
    await refuses(all, { ...drop, pages: ["a", "b"] }, '- b ("Page b")');
    await refuses(all, { ...drop, reasons: { a: "  " } }, "- a (");
  });

  test("needs to say where the user decided it, unless they do it in the browser", async () => {
    const all = await setup();
    await refuses(all, { pages: ["a"], reasons }, "`--basis`");
    await refuses(all, { ...drop, basis: { kind: "button" } }, "Only the user");
    const { useCases } = all;
    const iteration = await useCases.archive.archive(drop);
    expect(iteration.reasons).toEqual([
      {
        page: "a",
        missing: ["No steps in the plan yet"],
        reason: reasons.a,
        basis: { ...basis, at: expect.any(String) },
      },
    ]);
  });

  test("is also the page of a plan with open steps, but not a note", async () => {
    const all = await setup();
    await all.page("idea", "discuss", "note");
    await all.plan([step("s", ["a"], open)]);
    const note = await all.useCases.archive.archive({ pages: ["idea"] });
    expect(note.reasons).toBeUndefined();
    await refuses(all, { pages: ["the-plan"], basis }, "- the-plan (");
  });
});

describe("nothing is archived", () => {
  const task = (kind: string, id: string): NewTask => ({
    ...{ action: "execute-plan", phase: "plan", message: "Do it" },
    origin: { kind, id },
  });

  test.each([
    ["step", 'the step "Step s"', task("plan-step", "s")],
    ["measure", 'the measure "Speed"', task("measure", "speed")],
    ["decision", 'the decision "Decision d-a"', task("decision", "d-a@")],
    [
      "page",
      'the page "about-a"',
      {
        ...{ action: "review-page", message: "Look at it" },
        target: { kind: "page", id: "about-a" },
      },
    ],
  ])("while an agent works on a %s", async (_what, text, work) => {
    const all = await setup();
    await all.plan([step("s", ["a"], open)]);
    await all.page("faster", "impact", "impact", ["a"]);
    await all.useCases.saveRecord.upsertRecord("measures", {
      ...{ id: "speed", page: "faster", name: "Speed" },
      goal: { kind: "text", text: "It feels fast" },
    });
    if (work.origin?.kind === "decision") {
      const { records } = await snapshotOf(all);
      const decision = records.decisions?.find((d) => d.id === "d-a")?.data;
      const approval = decision?.approval as { at: string } | undefined;
      work = task("decision", `d-a@${approval?.at}`);
    }
    await all.useCases.sendSignal.send({ tasks: [work] });
    await refuses(all, drop, text);
  });

  test("while one of its pages is being grilled", async () => {
    const all = await setup();
    await all.useCases.saveRecord.upsertRecord(
      "grillings",
      {
        ...{ page: "about-a", title: "About a", phase: "discuss" },
        ...{ status: "running", repeat: true, maxRounds: 5, rounds: [] },
        startedAt: "2026-01-01T00:00:00.000Z",
      },
      "grill-about-a",
    );
    await refuses(all, drop, '"about-a" is being grilled');
  });

  test("while an open step that stays waits for one that would go", async () => {
    const all = await setup();
    await all.plan([
      step("s", ["a"], open),
      step("t", ["b"], { ...open, dependsOn: ["s"] }),
    ]);
    await refuses(all, drop, '"Step t" stays', '"Step s"');
    const both = { a: "Not needed", b: "Not needed" };
    await all.useCases.archive.archive({
      ...{ pages: ["a", "b"], reasons: both, basis },
    });
    expect((await all.savedPlan()).steps).toEqual([]);
  });
});

describe("steps that are not done", () => {
  test("leave the plan with their chain, and never count as done", async () => {
    const all = await setup();
    const { useCases, plan, savedPlan } = all;
    await plan(
      [
        step("s", ["a"]),
        step("t", ["a"], open),
        step("both", ["a", "b"], open),
        step("u", ["b"], open),
      ],
      { intent: "Faster", constraints: ["No new service"] },
    );
    const iteration = await useCases.archive.archive(drop);
    const saved = await savedPlan();
    expect(saved.steps).toMatchObject([
      { id: "both", carriesOut: ["b"] },
      { id: "u" },
    ]);
    expect(saved.archivedSteps?.map((s) => s.id)).toEqual(["s"]);
    const { chains, plan: earlier } = artifactsOf(iteration);
    expect(chains?.[0]?.steps).toEqual([{ id: "s", title: "Step s" }]);
    expect(earlier).toMatchObject({
      ...{ title: "P", intent: "Faster", constraints: ["No new service"] },
      steps: [
        { id: "s", status: "done", carriesOut: ["a"] },
        { id: "t", status: "pending", carriesOut: ["a"] },
        // It stays in the plan, and this is how far it was for the chain.
        { id: "both", status: "pending", carriesOut: ["a", "b"] },
      ],
    });

    const next = { ...saved, steps: [step("v", ["b"], { dependsOn: ["t"] })] };
    expect(dependenciesOf(next as never, "v")).toMatchObject([
      { id: "t", done: false },
    ]);
    await expect(
      plan([...saved.steps, step("t", ["b"], open)]),
    ).rejects.toThrow("already has a step");
  });

  test("stay in the plan for their chains if only its page is archived", async () => {
    const all = await setup();
    await all.plan([
      step("s", ["a"], open),
      step("docs", [], { ...open, dependsOn: ["s"] }),
      step("other", [], open),
    ]);
    const { artifacts } = await all.useCases.archive.archive({
      ...{ pages: ["the-plan"], reasons: { "the-plan": "A new one" }, basis },
    });
    expect((await all.savedPlan()).steps.map((s) => s.id)).toEqual([
      ...["s", "docs"],
    ]);
    expect(artifacts?.plan).toMatchObject({ steps: [{ id: "other" }] });
  });
});

test("deleting archived steps in the plan takes nothing from an iteration", async () => {
  const all = await setup();
  await all.plan([step("s", ["a"]), step("t", ["b"], open)]);
  await all.settle();
  const { artifacts } = await all.useCases.archive.archive();
  const { pages, iterations } = await snapshotOf(all);
  await all.useCases.saveRecord.upsertRecord("plan", {
    ...withoutArchivedSteps(
      await all.savedPlan(),
      pages,
      archivedPlanWork(iterations),
    ),
  });
  expect((await all.savedPlan()).archivedSteps ?? []).toEqual([]);
  const [iteration] = (await snapshotOf(all)).iterations;
  expect(iteration?.artifacts).toEqual(artifacts);
  expect(artifacts?.plan).toMatchObject({ steps: [{ id: "s" }] });
});

describe("an iteration has", () => {
  test("whole pages, the links that others lost, and what everything built on", async () => {
    const all = await setup();
    const { useCases, page } = all;
    await page("detail", "discuss", "note", ["b"], {
      ...{ parentSlug: "about-a", order: 30 },
    });
    await page("mix", "discuss", "note", ["about-a", "b"]);
    await all.settle();
    await page("a", "discover", "problem-brief", [], { body: "Changed" });
    const iteration = await useCases.archive.archive(drop);
    expect(iteration.pagesByPhase.discuss).toMatchObject([
      { slug: "about-a", dependsOn: ["a"], order: expect.any(Number) },
    ]);
    expect(iteration.links).toEqual([
      { page: "detail", dependsOn: ["b"], parentSlug: "about-a" },
      { page: "mix", dependsOn: ["about-a", "b"] },
    ]);
    const { "page:about-a": about, "page:mix": mix } = iteration.builtOn ?? {};
    expect(about).toHaveProperty("page:a");
    expect(Object.keys(mix ?? {})).toEqual(["page:about-a"]);
    expect(await all.drifted()).toEqual([]);
  });

  test("a copy of an impact page that stays, with its measures as they were", async () => {
    const all = await setup();
    const { useCases, page } = all;
    await page("faster", "impact", "impact", ["a", "b"]);
    const save = (data: object) =>
      useCases.saveRecord.upsertRecord(
        "measures",
        { page: "faster", name: "Speed", ...data },
        "speed",
      );
    await save(measuredOnce("It does"));
    const first = await useCases.archive.archive(drop);
    expect(shape(first)).toEqual(["a", "about-a", "faster (copy)"]);
    await save({ ...measuredOnce(""), results: undefined, name: "Renamed" });
    const kept = async () =>
      (await snapshotOf(all)).iterations.map((it) =>
        artifactsOf(it).measures?.map((m) => m.name),
      );
    expect(await kept()).toEqual([["Speed"]]);

    await useCases.archive.archive({
      ...{ pages: ["b"], reasons: { b: "Not needed" }, basis },
    });
    expect((await kept()).flat().sort()).toEqual([...["Renamed", "Speed"]]);
    // The id of an archived measure stays taken.
    await page("faster", "impact", "impact");
    await expect(save(measuredOnce("Again"))).rejects.toThrow(
      'already has a measure with the id "speed"',
    );
  });
});

describe("an open question and a proposal", () => {
  async function asked() {
    const all = await setup();
    await all.useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which one?", phase: "discuss" },
      "which",
    );
    const body = "[[hyperagentic:question:which]]";
    await all.page("about-a", "discuss", "note", ["a"], { body });
    await all.decide("idea", ["a"], {
      status: "proposed",
      approval: undefined,
    });
    const waiting = async () => {
      const snapshot = await snapshotOf(all);
      const { gaps } =
        chainsOf(snapshot).find((c) => c.problem.slug === "b") ?? {};
      return {
        start: whatWaits(snapshot)
          .map((w) => w.id)
          .filter((id) => id.includes(":")),
        sidebar: questionsView.phaseBadgeCount?.("discuss", snapshot as never),
        other: gaps?.map((g) => g.kind),
      };
    };
    return { ...all, waiting };
  }

  test("of an archived chain wait for nobody", async () => {
    const all = await asked();
    expect(await all.waiting()).toMatchObject({
      ...{ start: ["question:which", "decision:idea"], sidebar: 1 },
    });
    await all.useCases.archive.archive(drop);
    expect(await all.waiting()).toEqual({
      ...{ start: [], sidebar: null, other: ["no-step"] },
    });
  });

  test("still wait if another chain needs them", async () => {
    const all = await asked();
    await all.decide("idea", ["a", "b"], {
      ...{ status: "proposed", approval: undefined },
    });
    await all.page("about-b", "discuss", "note", ["b"], {
      body: "[[hyperagentic:question:which]]",
    });
    await all.useCases.archive.archive(drop);
    expect(await all.waiting()).toEqual({
      ...{ start: ["question:which", "decision:idea"], sidebar: 1 },
      other: ["open-question", "to-accept", "no-step"],
    });
  });
});

test("the search finds an archived measure by its name", async () => {
  const all = await setup();
  await all.page("faster", "impact", "impact", ["a"]);
  await all.useCases.saveRecord.upsertRecord("measures", {
    ...{ id: "speed", page: "faster", name: "Zippiness" },
    ...measuredOnce("It does"),
  });
  const { id } = await all.useCases.archive.archive(drop);
  const { hits } = await all.useCases.search.search("zippiness", {
    kinds: ["iteration"],
  });
  expect(hits).toMatchObject([{ path: `iterations/${id}/measure-speed` }]);
});

test("one of two chains takes only a copy of what they share", async () => {
  const all = await shared();
  const iteration = await all.useCases.archive.archive(drop);
  expect(shape(iteration)).toEqual(["a", "both (copy)"]);
  expect(iteration.links).toEqual([{ page: "both", dependsOn: ["a", "b"] }]);
});

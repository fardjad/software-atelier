/** What goes with a deleted page, what stays as removed, and what stops it. */
import { describe, expect, test } from "bun:test";
import { chainsOf } from "../src/playbooks/hyperagentic/model/chains/index.ts";
import type {
  Decision,
  Question,
} from "../src/playbooks/hyperagentic/model/decisions/index.ts";
import { measuredOnce, open, setup, step } from "./support/chains.ts";

type Setup = Awaited<ReturnType<typeof setup>>;
const basis = { kind: "quote", quote: "Delete it" };

const snapshotOf = ({ useCases }: Setup) => useCases.readSnapshot.getSnapshot();
const gapsOf = async (all: Setup, problem: string) =>
  chainsOf(await snapshotOf(all))
    .find((c) => c.problem.slug === problem)
    ?.gaps.map((g) => g.kind);
const decision = async ({ useCases }: Setup, id: string) =>
  (await useCases.readContent.getRecord("decisions", id))?.data as unknown as
    | Decision
    | undefined;
const question = async ({ useCases }: Setup, id: string) =>
  (await useCases.readContent.getRecord("questions", id))?.data as unknown as
    | Question
    | undefined;
const ask = ({ useCases }: Setup, id: string, more: object = {}) =>
  useCases.saveRecord.upsertRecord(
    "questions",
    { title: `Question ${id}`, ...more },
    id,
  );
const showing = (id: string) => ({
  body: `[[hyperagentic:question:${id}]]`,
});

/** Deletes pages, after a check that the preview says the same and changes nothing. */
async function remove(
  all: Setup,
  pages: readonly string[],
  more: { readonly withGroups?: boolean } = {},
) {
  const input = { pages, basis, ...more };
  const before = JSON.stringify((await snapshotOf(all)).records);
  const preview = await all.useCases.deletePages.preview(input);
  expect(JSON.stringify((await snapshotOf(all)).records)).toBe(before);
  const result = await all.useCases.deletePages.deletePages(input);
  expect(result).toEqual(preview);
  return result.effects.map((e) => `${e.outcome}: ${e.kind} ${e.title}`);
}

describe("a decision", () => {
  test("goes with the last page that links to it, although its problem stays", async () => {
    const all = await setup();
    await all.page("about-a", "discuss", "note", ["a", "d-a"]);
    expect(await remove(all, ["about-a"])).toEqual([
      "deleted: Decision Decision d-a",
    ]);
    expect(await decision(all, "d-a")).toBeUndefined();
    expect(await all.slugs()).toEqual(["a", "about-b", "b", "the-plan"]);
  });

  test("goes with its problem", async () => {
    const all = await setup();
    await remove(all, ["a"]);
    expect(await decision(all, "d-a")).toBeUndefined();
  });

  test("stays accepted if another page uses it, or the deleted one only mentions it", async () => {
    const all = await setup();
    await all.page("about-a", "discuss", "note", ["a", "d-a"], {
      body: "Other than d-b, which is about something else",
    });
    await all.page("second", "discuss", "note", ["a"], { body: "See d-a" });
    expect(await remove(all, ["about-a"])).toEqual([
      "kept: Decision Decision d-a",
    ]);
    expect((await decision(all, "d-a"))?.status).toBe("accepted");
    expect((await decision(all, "d-b"))?.status).toBe("accepted");
  });

  test("stays for another problem, and for an iteration that has it", async () => {
    const all = await setup();
    await all.decide("both", ["a", "b"]);
    await remove(all, ["a", "about-a"]);
    expect(await decision(all, "both")).toMatchObject({
      ...{ status: "accepted", problems: ["b"] },
    });

    await all.useCases.archive.archive({
      ...{ pages: ["b"], reasons: { b: "Over" }, basis },
    });
    await all.page("note", "discuss", "note", ["both"]);
    expect(await remove(all, ["note"])).toEqual([
      "kept: Decision Decision both",
    ]);
    // The archived chain needs its problem to come back.
    expect((await decision(all, "both"))?.problems).toEqual(["b"]);
  });

  test("is marked as removed if something still points to it, and then closes no gap", async () => {
    const all = await setup();
    await all.decide("next", ["b"], { dependsOn: ["d-a"] });
    await all.page("other", "discuss", "note", ["d-a"]);
    expect(await remove(all, ["a", "about-a", "other"])).toEqual([
      "removed: Decision Decision d-a",
    ]);
    const removed = await decision(all, "d-a");
    expect(removed).toMatchObject({
      ...{ status: "removed", verdict: "Verdict d-a" },
      approval: { quote: "Yes" },
      removal: { page: "Page a", approval: { quote: "Delete it" } },
    });

    const { validation } = await snapshotOf(all);
    expect(
      validation.issues
        .filter((i) => i.code === "builds-on-replaced-decision")
        .map((i) => i.artifactId),
    ).toEqual(["record:decisions:next"]);

    // A new page with the same slug starts from nothing.
    await all.problem("a");
    await all.page("new", "discuss", "note", ["a"]);
    expect((await all.chain("a")).decisions).toEqual([]);
    expect(await gapsOf(all, "a")).toContain("no-decision");

    const drop = () => all.useCases.saveRecord.deleteRecord("decisions", "d-a");
    await expect(drop()).rejects.toThrow(
      'The decision "Decision next" still points',
    );
    await all.decide("next", ["b"], { dependsOn: [], approval: basis });
    expect(await drop()).toEqual({ deleted: true });
  });

  test("stays removed unless the user accepts it again", async () => {
    const all = await setup();
    await all.decide("next", ["b"], { dependsOn: ["d-a"] });
    await remove(all, ["a", "about-a"]);
    const save = (more: object) => all.decide("d-a", [], more);
    await save({ status: "removed", topic: "Lists", removal: undefined });
    expect(await decision(all, "d-a")).toMatchObject({
      ...{ topic: "Lists", removal: { page: "Page a" } },
    });
    await expect(save({})).rejects.toThrow("before the decision was removed");
    await expect(save({ status: "proposed" })).rejects.toThrow(
      "Accept it again with a new approval",
    );
    await save({ approval: { kind: "quote", quote: "Yes, again" } });
    const again = await decision(all, "d-a");
    expect(again?.status).toBe("accepted");
    expect(again?.removal).toBeUndefined();
    await expect(
      all.decide("d-b", ["b"], { status: "removed" }),
    ).rejects.toThrow("only removed when its page is deleted");
  });

  test("that two others replaced applies again only when both are gone", async () => {
    const all = await setup();
    await all.decide("one", ["a"]);
    await all.problem("c");
    await all.decide("two", ["c"]);
    await all.decide("d-b", ["b"], {
      status: "replaced",
      replacement: { by: ["one", "two"], approval: basis },
    });
    await remove(all, ["a", "about-a"]);
    expect(await decision(all, "d-b")).toMatchObject({
      ...{ status: "replaced", replacement: { by: ["two"] } },
    });
    expect(await remove(all, ["c"])).toEqual([
      "deleted: Decision Decision two",
      "restored: Decision Decision d-b",
    ]);
    const restored = await decision(all, "d-b");
    expect(restored).toMatchObject({
      ...{ status: "accepted", approval: { quote: "Yes" } },
    });
    expect(restored?.replacement).toBeUndefined();
  });

  test("in between two others leaves the older one replaced by the newest", async () => {
    const all = await setup();
    await all.problem("c");
    for (const [id, next] of [
      ["d-b", "middle"],
      ["middle", "newest"],
    ] as const) {
      await all.decide(next, [next === "middle" ? "c" : "a"]);
      const { title, verdict, problems } = (await decision(all, id)) ?? {};
      await all.decide(id, problems ?? [], {
        ...{ title, verdict, status: "replaced" },
        replacement: { by: [next], approval: basis },
      });
    }
    expect(await remove(all, ["c"])).toEqual([
      "deleted: Decision Decision middle",
    ]);
    expect(await decision(all, "d-b")).toMatchObject({
      ...{ status: "replaced", replacement: { by: ["newest"] } },
    });
  });

  test("needs the user if another one would apply again", async () => {
    const all = await setup();
    await all.decide("next", ["a"]);
    await all.decide("d-b", ["b"], {
      status: "replaced",
      replacement: { by: ["next"], approval: basis },
    });
    await all.decide("next", ["a"], { status: "proposed" });
    await all.decide("d-a", ["a"], { status: "proposed" });
    const { deletePages } = all.useCases;
    expect(await deletePages.preview({ pages: ["a"] })).toMatchObject({
      ...{ needsBasis: true, takesDecisionBack: true },
    });
    await expect(deletePages.deletePages({ pages: ["a"] })).rejects.toThrow(
      "--basis",
    );
  });

  test("about no work says nothing any more without its problem", async () => {
    const all = await setup();
    await all.decide("none", ["a"], { noWork: true });
    await all.page("log", "discuss", "note", ["none"]);
    await remove(all, ["a", "about-a"]);
    const left = await decision(all, "none");
    expect(left).toMatchObject({ status: "accepted", problems: [] });
    expect(left?.noWork).toBeUndefined();
  });

  test("needs the user if it is accepted, and nothing is deleted without them", async () => {
    const all = await setup();
    const { deletePages } = all.useCases;
    expect(await deletePages.preview({ pages: ["a"] })).toMatchObject({
      ...{ needsBasis: true, takesDecisionBack: true },
    });
    await expect(deletePages.deletePages({ pages: ["a"] })).rejects.toThrow(
      "--basis",
    );
    expect(await all.slugs()).toContain("a");
    await all.decide("d-a", ["a"], { status: "proposed" });
    await deletePages.deletePages({ pages: ["a"] });
    expect(await decision(all, "d-a")).toBeUndefined();
  });
});

describe("a question", () => {
  test("of a page or its grilling goes with it, and leaves no gap in another chain", async () => {
    const all = await setup();
    for (const id of ["shown", "asked"]) await ask(all, id);
    await all.page("about-a", "discuss", "note", ["a"], showing("shown"));
    await all.useCases.saveRecord.upsertRecord(
      "grillings",
      {
        ...{ page: "about-a", title: "About a", phase: "discuss" },
        ...{ status: "stopped", repeat: true, maxRounds: 5 },
        rounds: [
          {
            ...{ by: "interview", summary: "", found: [] },
            ...{ questions: ["asked"], at: "2026-01-01T00:00:00.000Z" },
          },
        ],
        startedAt: "2026-01-01T00:00:00.000Z",
      },
      "grill-about-a",
    );
    expect(await remove(all, ["about-a"])).toEqual([
      "deleted: Question Question asked",
      "deleted: Question Question shown",
      "deleted: Grilling Page about-a",
    ]);
    expect(await gapsOf(all, "b")).not.toContain("open-question");

    await all.page("about-a", "discuss", "note", ["a"]);
    expect((await snapshotOf(all)).records.grillings ?? []).toEqual([]);
  });

  test("that something still points to is marked as removed, and nobody can ask it again", async () => {
    const all = await setup();
    await ask(all, "which");
    await all.page("extra", "discuss", "note", ["b"], showing("which"));
    await all.plan([step("s", ["b"], { ...open, description: "See which" })]);
    expect(await remove(all, ["extra"])).toEqual([
      "removed: Question Question which",
    ]);
    expect(await question(all, "which")).toMatchObject({
      ...{ status: "removed", removal: { page: "Page extra" } },
    });
    expect(await gapsOf(all, "b")).not.toContain("open-question");
    await expect(ask(all, "which", { status: "open" })).rejects.toThrow(
      "only removed when its page is deleted",
    );
  });
});

describe("the plan", () => {
  test("loses the open steps of the page, and keeps finished ones without it", async () => {
    const all = await setup();
    await all.plan([
      step("done", ["a"]),
      step("open", ["a"], open),
      step("shared", ["a", "b"], open),
    ]);
    expect(await remove(all, ["a", "about-a"])).toEqual([
      "deleted: Decision Decision d-a",
      "deleted: Step Step open",
      "kept: Step Step done",
    ]);
    const { steps } = await all.savedPlan();
    expect(steps.map((s) => [s.id, s.carriesOut])).toEqual([
      ["done", []],
      ["shared", ["b"]],
    ]);
    await all.problem("a");
    expect((await all.chain("a")).steps).toEqual([]);
    expect((await all.chain("b")).steps).toEqual(["shared"]);
  });

  test("keeps everything if a step that stays depends on one that would go", async () => {
    const all = await setup();
    await all.plan([
      step("first", ["a"], open),
      step("then", ["b"], { ...open, dependsOn: ["first"] }),
    ]);
    const input = { pages: ["a"], basis };
    const why = /"Step then" stays .* depends on the step "Step first"/;
    await expect(all.useCases.deletePages.preview(input)).rejects.toThrow(why);
    await expect(all.useCases.deletePages.deletePages(input)).rejects.toThrow(
      why,
    );
    expect(await all.slugs()).toContain("a");
  });
});

test("a whole chain goes with its measures and what was said about it, but not what another one needs", async () => {
  const all = await setup();
  await all.page("both", "discuss", "note", ["a", "b"]);
  await all.page("faster", "impact", "impact", ["a"]);
  await all.useCases.saveRecord.upsertRecord(
    "measures",
    { page: "faster", name: "Speed", ...measuredOnce("Quick") },
    "speed",
  );
  const { pages, keptPages } = await all.useCases.deletePages.preview({
    ...{ pages: ["about-a"], withGroups: true },
  });
  expect(pages.map((p) => p.slug).sort()).toEqual(["a", "about-a", "faster"]);
  expect(keptPages.map((p) => p.slug)).toEqual(["both"]);
  await remove(all, ["about-a"], { withGroups: true });
  const { records } = await snapshotOf(all);
  expect(records.measures ?? []).toEqual([]);
  expect(records.chains?.map((r) => r.id)).toEqual(["chain-b"]);
  expect(await all.slugs()).toContain("both");
});

test("nothing is deleted if something else would go than somebody saw", async () => {
  const all = await setup();
  const { deletePages } = all.useCases;
  const input = { pages: ["about-a"], withGroups: true, basis };
  const { revision: ifRevision } = await deletePages.preview(input);
  await all.decide("late", ["a"]);
  await expect(
    deletePages.deletePages({ ...input, ifRevision }),
  ).rejects.toThrow("Something changed since you saw");
  expect(await all.slugs()).toContain("about-a");
  const { revision } = await deletePages.preview(input);
  await deletePages.deletePages({ ...input, ifRevision: revision });
});

test("nothing is deleted while an agent works on a page", async () => {
  const all = await setup();
  await all.useCases.sendSignal.send({
    signalTarget: "workspace",
    tasks: [
      {
        ...{ action: "update-page", phase: "discover", message: "Do it" },
        target: { kind: "page", id: "a", label: "A" },
      },
    ],
  });
  await expect(
    all.useCases.deletePages.deletePages({ pages: ["a"], basis }),
  ).rejects.toThrow('An agent works on the page "a"');
  expect(await all.slugs()).toContain("a");
});

test("a page that came back leaves its earlier plan behind, and the empty iteration goes", async () => {
  const all = await setup();
  await all.plan([step("s", ["a"])]);
  await all.settle();
  await all.useCases.archive.archive({ pages: ["a"] });
  await all.useCases.unarchive.unarchive({ pages: ["a"] });
  expect(await all.useCases.readContent.listIterations()).toHaveLength(1);
  await remove(all, ["a"], { withGroups: true });
  expect(await all.useCases.readContent.listIterations()).toEqual([]);
  await all.problem("a");
  expect((await all.chain("a")).steps).toEqual([]);
});

test("nothing that stays is drifted by it", async () => {
  const all = await setup();
  await all.decide("both", ["a", "b"]);
  await all.page("about-b", "discuss", "note", ["b", "both", "a"]);
  await all.settle();
  await remove(all, ["a"]);
  expect(await all.drifted()).toEqual([]);
});

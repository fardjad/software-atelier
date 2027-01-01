/** What comes back from an iteration, and what the iteration still has afterwards. */
import { describe, expect, test } from "bun:test";
import { listIterationPages, type Page } from "../src/model/index.ts";
import { whatWaits } from "../src/playbooks/hyperagentic/application/chains/index.ts";
import {
  artifactsOf,
  chainsOf,
  gapTask,
  planPageIn,
} from "../src/playbooks/hyperagentic/model/chains/index.ts";
import { measuredOnce, open, setup, shape, step } from "./support/chains.ts";
import { moveTime } from "./support/clock.ts";

type Setup = Awaited<ReturnType<typeof setup>>;

const basis = { kind: "quote", quote: "We do it after all" };
const goal = { kind: "text", text: "It feels fast" };

const snapshotOf = ({ useCases }: Setup) => useCases.readSnapshot.getSnapshot();
const archive = (all: Setup, ...pages: readonly string[]) =>
  all.useCases.archive.archive({ pages });
/** Archives a chain that is not ready. */
const drop = (all: Setup, page: string) =>
  all.useCases.archive.archive({
    ...{ pages: [page], reasons: { [page]: "Not now" }, basis },
  });
const bringBack = (all: Setup, ...pages: readonly string[]) =>
  all.useCases.unarchive.unarchive({ pages, basis });
const iterationsOf = async (all: Setup) => (await snapshotOf(all)).iterations;
const pageOf = async (all: Setup, slug: string) =>
  (await snapshotOf(all)).pages.find((p) => p.slug === slug);
const gapsOf = async (all: Setup, slug: string) =>
  chainsOf(await snapshotOf(all))
    .find((c) => c.problem.slug === slug)
    ?.gaps.map((g) => g.kind);

/** Adds an impact page with a measure, and two results that an agent and a person added. */
async function measured(all: Setup, problems: readonly string[]) {
  await all.page("faster", "impact", "impact", problems);
  const save = (results: readonly object[]) =>
    all.useCases.saveRecord.upsertRecord(
      "measures",
      { ...{ page: "faster", name: "Speed", goal, prompt: "Ask" }, results },
      "speed",
    );
  await save(measuredOnce("Slow").results);
  const first = (await snapshotOf(all)).records.measures?.[0]?.data as {
    results: readonly object[];
  };
  await save([...first.results, ...measuredOnce("Fast").results]);
}

const resultsOf = async (all: Setup) =>
  (
    (await snapshotOf(all)).records.measures?.[0]?.data as
      | { results: readonly { value: string }[] }
      | undefined
  )?.results.map((r) => r.value);

/** Everything that archiving and unarchiving has to leave as it was. */
async function content(all: Setup) {
  const { pages, records, drift } = await snapshotOf(all);
  const { plan: _, ...others } = records;
  const data = Object.entries(others).map(([name, list]) => [
    name,
    list
      // Both times only say when the chain came back.
      .map(({ data }) => ({ ...data, updatedAt: "", cameBackAt: "" }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ]);
  return {
    pages: Object.fromEntries(pages.map((p) => [p.slug, p])),
    records: Object.fromEntries(data),
    drifted: drift.nodes
      .filter((n) => n.drifted)
      .map((n) => [n.id, n.driftReasons.map((r) => r.upstreamId)]),
  };
}

describe("a chain that comes back", () => {
  test("has its pages, measures, links, and drift as before, and the plan stays as it is", async () => {
    const all = await setup();
    const { useCases, page } = all;
    await all.plan([
      step("s", ["a"]),
      step("t", ["b"], open),
      step("u", ["a"], open),
    ]);
    // The archive takes a step out of the plan. That makes this page no more drifted.
    await page("about-a", "discuss", "note", ["a", "record:plan:default"]);
    await measured(all, ["b", "a"]);
    await page("detail", "discuss", "note", ["b", "a", "d-b"], {
      ...{ parentSlug: "about-a", order: 30 },
    });
    await useCases.saveRecord.upsertRecord(
      "grillings",
      {
        ...{ page: "about-a", title: "About a", phase: "discuss" },
        ...{ status: "stopped", repeat: true, maxRounds: 5, rounds: [] },
        startedAt: "2026-01-01T00:00:00.000Z",
      },
      "grill-about-a",
    );
    await all.settle();
    await page("b", "discover", "problem-brief", [], { body: "Changed" });
    await page("a", "discover", "problem-brief", [], { body: "Changed too" });
    const before = await content(all);
    expect(before.drifted).not.toBeEmpty();
    expect(await resultsOf(all)).toEqual(["Slow", "Fast"]);

    const { id } = await drop(all, "a");
    const plan = await all.savedPlan();
    expect(await content(all)).not.toEqual(before);
    const result = await bringBack(all, "about-a");
    expect(result).toEqual({
      pages: expect.arrayContaining(["a", "about-a"]),
      ...{ iterations: [1], removed: [] },
    });
    expect(await content(all)).toEqual(before);
    expect(await all.savedPlan()).toEqual(plan);

    // Only its earlier plan keeps the iteration there.
    const [left] = await iterationsOf(all);
    expect(left?.id).toBe(id);
    expect(left && listIterationPages(left)).toEqual([]);
    expect(left?.reasons).toBeUndefined();
    expect(left?.links).toBeUndefined();
  });

  test("is ready if nothing changed, and can be archived again and again", async () => {
    const all = await setup();
    await all.plan([step("s", ["a"])]);
    await all.settle();
    for (const _ of [1, 2, 3]) {
      expect(await gapsOf(all, "a")).toEqual([]);
      await archive(all, "a");
      await bringBack(all, "a");
    }
    expect(await gapsOf(all, "a")).toEqual([]);
    // The ones in between had nothing left.
    expect((await iterationsOf(all)).map((it) => it.number)).toEqual([1]);
  });

  test("is as ready as before if its iteration only lists the ids of its steps", async () => {
    const all = await setup();
    await all.plan([step("s", ["a"])]);
    await all.settle();
    await archive(all, "a");
    const [old] = await iterationsOf(all);
    if (!old) throw new Error("No iteration");
    const { plan: _, ...artifacts } = old.artifacts ?? {};
    await all.repository.saveIteration({ ...old, artifacts });
    await all.plan([]);
    await bringBack(all, "a");
    expect(await gapsOf(all, "a")).toEqual([]);
    await expect(
      all.plan([step("s", ["b"], { title: "Other work" })]),
    ).rejects.toThrow("already has a step");
  });

  test("needs the user if it was archived with a reason", async () => {
    const all = await setup();
    await drop(all, "a");
    const before = await content(all);
    await expect(
      all.useCases.unarchive.unarchive({ pages: ["a"] }),
    ).rejects.toThrow("`--basis`");
    expect(await content(all)).toEqual(before);
    await bringBack(all, "a");
    expect(await gapsOf(all, "a")).toEqual(["no-step"]);
    // No plan was for it, so nothing is left.
    expect(await iterationsOf(all)).toEqual([]);
  });

  test("is archived and taken back only for what the user said about it since then", async () => {
    const all = await setup();
    const say = async (body: string) => {
      const { id } = await all.useCases.comments.addComment({
        ...{ phase: "discover", author: "human", body },
        target: { kind: "page", id: "b", label: "B" },
      });
      return { kind: "comment", id };
    };
    const archive = (basis: object) =>
      all.useCases.archive.archive({
        ...{ pages: ["a"], reasons: { a: "We drop it" }, basis },
      });
    const unarchive = (basis: object) =>
      all.useCases.unarchive.unarchive({ pages: ["a"], basis });
    const drop = await say("Drop it");
    await archive(drop);
    await expect(unarchive(drop)).rejects.toThrow("about something earlier");
    moveTime(1000);
    await unarchive(await say("We need it after all"));
    await expect(archive(drop)).rejects.toThrow("about something earlier");
    moveTime(1000);
    await archive(await say("No, drop it"));
  });

  test("makes nothing that stayed drifted, such as a newer plan", async () => {
    const all = await setup();
    await all.page("old-model", "model", "domain-model", ["about-a"]);
    await all.plan([step("s", ["a"])]);
    await all.settle();
    await archive(all, "a", "the-plan");
    await all.plan([step("new", ["b"], open)]);
    await all.page("new-plan", "plan", "executable-plan");
    await all.settle();
    await bringBack(all, "a");
    expect(await all.slugs()).toContain("old-model");
    expect(await all.drifted()).toEqual([]);
  });

  test("gets its open questions back", async () => {
    const all = await setup();
    await all.useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which one?", phase: "discuss" },
      "which",
    );
    const body = "[[hyperagentic:question:which]]";
    await all.page("about-a", "discuss", "note", ["a"], { body });
    const waits = async () => whatWaits(await snapshotOf(all)).map((w) => w.id);
    await drop(all, "a");
    expect(await waits()).not.toContain("question:which");
    await bringBack(all, "a");
    expect(await waits()).toContain("question:which");
    expect(await gapsOf(all, "a")).toContain("open-question");
  });
});

describe("nothing comes back", () => {
  test("if another page has the slug now", async () => {
    const all = await setup();
    await drop(all, "a");
    await all.page("about-a", "discuss", "note");
    const before = await content(all);
    await expect(bringBack(all, "a")).rejects.toThrow(
      'The page "about-a" cannot come back',
    );
    expect(await content(all)).toEqual(before);
  });

  test("if another measure has the id now", async () => {
    const all = await setup();
    await measured(all, ["a"]);
    await drop(all, "a");
    await all.page("other", "impact", "impact", ["b"]);
    const { records } = await snapshotOf(all);
    expect(records.measures ?? []).toEqual([]);
    await all.repository.saveRecord("measures", {
      ...{ id: "speed", collection: "measures", updatedAt: "" },
      data: { id: "speed", page: "other", name: "Other", goal, results: [] },
    });
    const before = await content(all);
    await expect(bringBack(all, "a")).rejects.toThrow('the same id, "speed"');
    expect(await content(all)).toEqual(before);
  });

  test("if it was never archived", async () => {
    const all = await setup();
    await expect(bringBack(all, "a")).rejects.toThrow("is not archived");
    await expect(bringBack(all, "nothing")).rejects.toThrow("No iteration has");
  });
});

describe("the finished steps of an earlier plan", () => {
  async function changed() {
    const all = await setup();
    await all.plan([step("s", ["a"])]);
    await all.settle();
    await archive(all, "a");
    await bringBack(all, "a");
    const write = async (body: string) => {
      await all.page("about-a", "discuss", "note", ["a"], { body });
      await all.settle();
    };
    await write("New idea");
    const say = (noNewSteps: unknown) =>
      all.useCases.saveRecord.upsertRecord(
        "chains",
        { problem: "a", needsModel: false, needsImpact: false, noNewSteps },
        "chain-a",
      );
    return { ...all, write, say };
  }

  test("count until a page changes, and new steps close that", async () => {
    const all = await changed();
    expect(await gapsOf(all, "a")).toEqual(["changed-since-plan"]);
    await all.plan([step("new", ["a"], open)]);
    expect(await gapsOf(all, "a")).toEqual(["step-not-done"]);
    await all.plan([step("new", ["a"])]);
    expect(await gapsOf(all, "a")).toEqual([]);
  });

  test("still count if somebody says that no new step is needed, until the next change", async () => {
    const all = await changed();
    await all.say(true);
    expect(await gapsOf(all, "a")).toEqual([]);
    const said = async () =>
      chainsOf(await snapshotOf(all)).find((c) => c.problem.slug === "a")
        ?.noNewSteps;
    const first = await said();
    expect(first).toMatchObject({ at: expect.any(String) });
    // Saving the record again does not say it for the change.
    await all.write("Another idea");
    await all.say(first);
    expect(await gapsOf(all, "a")).toEqual(["changed-since-plan"]);

    await all.say(true);
    await archive(all, "a");
    await bringBack(all, "a");
    expect(await gapsOf(all, "a")).toEqual([]);
  });

  test("are the only reason for saying that", async () => {
    const all = await setup();
    await expect(
      all.useCases.saveRecord.upsertRecord(
        "chains",
        { problem: "a", noNewSteps: true },
        "chain-a",
      ),
    ).rejects.toThrow("did not");
  });

  test("do not hide the ones that were not done, and the task for planning names both", async () => {
    const all = await setup();
    await all.plan([
      step("s", ["a"], { note: "It works with a cache" }),
      step("t", ["a"], open),
      step("both", ["a", "b"], open),
    ]);
    await drop(all, "a");
    await bringBack(all, "a");
    expect(await gapsOf(all, "a")).toEqual(["no-step"]);
    const snapshot = await snapshotOf(all);
    const chains = chainsOf(snapshot);
    const chain = chains.find((c) => c.problem.slug === "a");
    const { message = "" } = (chain && gapTask(chain, chains, snapshot)) ?? {};
    expect(message).toContain("of iteration #1 was for it before:");
    expect(message).toContain('`s` "Step s": done. It works with a cache');
    expect(message).toContain('`t` "Step t": not done');
    expect(message).toContain('`both` "Step both": not done');
  });

  test("have results if their iteration was ready, whatever the time of these says", async () => {
    const all = await setup();
    await measured(all, ["a"]);
    await all.plan([step("s", ["a"])]);
    await all.settle();
    await archive(all, "a");
    const [old] = await iterationsOf(all);
    if (!old) throw new Error("No iteration");
    const { plan } = artifactsOf(old);
    const steps = plan?.steps.map((s) => ({ ...s, completedAt: "2999-01-01" }));
    await all.repository.saveIteration({
      ...old,
      artifacts: { ...old.artifacts, plan: { ...plan, steps } },
    });
    await bringBack(all, "a");
    expect(await gapsOf(all, "a")).toEqual([]);
  });

  test("do not turn a result from before the work into a new one", async () => {
    const all = await setup();
    await measured(all, ["a"]);
    await all.plan([step("s", ["a"], { completedAt: "2999-01-01" })]);
    await all.settle();
    expect(await gapsOf(all, "a")).toEqual(["not-measured"]);
    await drop(all, "a");
    await bringBack(all, "a");
    expect(await gapsOf(all, "a")).toEqual(["not-measured"]);
  });
});

describe("a page that two chains share", () => {
  async function both() {
    const all = await setup();
    await measured(all, ["a", "b"]);
    await all.plan([step("s", ["a"]), step("t", ["b"])]);
    await all.settle();
    return all;
  }
  const addResult = async (all: Setup, value: string) => {
    await all.useCases.runOperation.runOperation("record-result", {
      ...{ measure: "speed", value, met: true },
    });
  };
  const edit = (all: Setup, problems: readonly string[], body: string) =>
    all.page("faster", "impact", "impact", problems, { body });

  test("stays as it is if it never left, and the copy goes away", async () => {
    const all = await both();
    await archive(all, "a");
    await edit(all, ["b"], "Newer");
    await bringBack(all, "a");
    expect(await pageOf(all, "faster")).toMatchObject({
      ...{ body: "Newer", dependsOn: ["a", "b"] },
    });
    expect((await iterationsOf(all)).map(shape)).toEqual([[]]);
  });

  test("has its newest text and each result once, in whatever order the chains come back", async () => {
    for (const order of [
      ["a", "b"],
      ["b", "a"],
    ]) {
      const all = await both();
      await archive(all, "a");
      await edit(all, ["b"], "Newer");
      await addResult(all, "Faster");
      await all.settle();
      await archive(all, "b");
      expect(await all.slugs()).not.toContain("faster");

      const [first = "", second = ""] = order;
      await bringBack(all, first);
      expect(await pageOf(all, "faster")).toMatchObject({
        ...{ body: "Newer", dependsOn: [first] },
      });
      expect(await resultsOf(all)).toEqual(["Slow", "Fast", "Faster"]);
      const other = (await iterationsOf(all)).find((it) =>
        artifactsOf(it).chains?.some((c) => c.problem === second),
      );
      expect(shape(other)).toContain("faster (copy)");

      await addResult(all, "Fastest");
      await bringBack(all, second);
      const page = await pageOf(all, "faster");
      expect(page?.body).toBe("Newer");
      expect([...(page?.dependsOn ?? [])].sort()).toEqual(["a", "b"]);
      expect(await resultsOf(all)).toEqual([
        ...["Slow", "Fast", "Faster", "Fastest"],
      ]);
      expect(await gapsOf(all, "a")).toEqual([]);
      expect(await gapsOf(all, "b")).toEqual([]);
      expect(await all.drifted()).toEqual([]);
    }
  });

  test("gets a result back that only the copy has", async () => {
    const all = await both();
    await archive(all, "a");
    const [record] = (await snapshotOf(all)).records.measures ?? [];
    if (!record) throw new Error("No measure");
    const results = (record.data.results as readonly object[]).slice(1);
    await all.repository.saveRecord("measures", {
      ...record,
      data: { ...record.data, results },
    });
    await bringBack(all, "a");
    expect(await resultsOf(all)).toEqual(["Slow", "Fast"]);
  });
});

test("links come back with the page that they lead to, also in another iteration", async () => {
  const all = await setup();
  await all.page("detail", "discuss", "note", ["b", "about-a"]);
  await all.settle();
  await drop(all, "a");
  await drop(all, "b");
  const links = async () => (await pageOf(all, "detail"))?.dependsOn;

  await bringBack(all, "b");
  expect(await links()).toEqual(["b"]);
  await bringBack(all, "a");
  expect(await links()).toEqual(["b", "about-a"]);

  await drop(all, "a");
  await drop(all, "b");
  await bringBack(all, "a");
  await bringBack(all, "b");
  expect(await links()).toEqual(["b", "about-a"]);
});

describe("an iteration", () => {
  test("gives everything back at once, and goes away if nothing is left", async () => {
    const all = await setup();
    await all.page("idea", "discuss", "note");
    await archive(all, "idea");
    await all.page("idea-2", "discuss", "note");
    await archive(all, "idea-2");
    const [, second] = await iterationsOf(all);
    const { removed } = await all.useCases.unarchive.unarchive({
      iteration: second?.id ?? "",
    });
    expect(removed).toEqual([2]);
    await all.page("idea-3", "discuss", "note");
    await archive(all, "idea-3");
    expect((await iterationsOf(all)).map((it) => it.number)).toEqual([1, 2]);
  });

  test("keeps the chains that stay in it, with what they need", async () => {
    const all = await setup();
    await measured(all, ["a", "b"]);
    await all.plan([step("s", ["a"]), step("t", ["b"])]);
    await all.settle();
    await archive(all, "a", "b");
    await bringBack(all, "a");
    const [left] = await iterationsOf(all);
    expect(shape(left)).toEqual(["about-b", "b", "faster (copy)"]);
    if (!left) throw new Error("No iteration");
    const { chains, measures, cameBack } = artifactsOf(left);
    expect(chains?.map((c) => c.problem)).toEqual(["b"]);
    expect(measures?.map((m) => m.id)).toEqual(["speed"]);
    expect(cameBack).toMatchObject([{ page: "a", steps: ["s"] }]);
    await bringBack(all, "b");
    expect(await all.drifted()).toEqual([]);
    expect(await gapsOf(all, "b")).toEqual([]);
  });

  test("that does not list chains gives single pages back", async () => {
    const all = await setup();
    await all.plan([step("s", ["a"]), step("t", ["b"])]);
    await all.settle();
    await archive(all, "a", "b");
    const [old] = await iterationsOf(all);
    if (!old) throw new Error("No iteration");
    await all.repository.saveIteration({ ...old, artifacts: {} });
    await bringBack(all, "about-a");
    expect(await all.slugs()).toEqual(["about-a", "the-plan"]);
  });
});

describe("the page of a plan that comes back", () => {
  async function oldPlan() {
    const all = await setup();
    await all.plan([step("s", ["a"])]);
    await all.settle();
    await archive(all, "a", "the-plan");
    await all.plan([step("new", ["b"], open)]);
    return all;
  }

  test("is not the page of the current plan, and archiving it again moves no step", async () => {
    const all = await oldPlan();
    await bringBack(all, "the-plan");
    expect(await all.drifted()).toEqual([]);
    expect(planPageIn(await snapshotOf(all))).toBeUndefined();
    await all.page("new-plan", "plan", "executable-plan");
    const current = async () => planPageIn(await snapshotOf(all))?.slug;
    expect(await current()).toBe("new-plan");
    // What it says is not about the steps of now.
    await all.settle();
    await all.page("the-plan", "plan", "executable-plan", [], { body: "New" });
    expect(await all.drifted()).toEqual([]);

    const plan = await all.savedPlan();
    await all.useCases.archive.archive({ pages: ["the-plan"] });
    expect(await all.savedPlan()).toEqual(plan);
    await bringBack(all, "the-plan");
    expect(await current()).toBe("new-plan");
    // A new page can have the slug of an archived one.
    await all.useCases.archive.archive({ pages: ["the-plan"] });
    await all.useCases.deletePages.deletePages({ pages: ["new-plan"] });
    await all.page("the-plan", "plan", "executable-plan");
    expect(await current()).toBe("the-plan");
  });
});

test("a phase that is turned off is shown again when one of its pages comes back", async () => {
  const all = await setup();
  await all.page("term", "model", "note");
  await archive(all, "term");
  const phases = async () => (await snapshotOf(all)).initiative.enabledPhases;
  await all.useCases.manageInitiatives.updateInitiative({
    enabledPhases: (await phases()).filter((p) => p !== "model"),
  });
  expect(await phases()).not.toContain("model");
  await bringBack(all, "term");
  expect(await phases()).toContain("model");
});

test("a page keeps who wrote it, and when", async () => {
  const all = await setup();
  const before = (await pageOf(all, "a")) as Page;
  await drop(all, "a");
  await bringBack(all, "a");
  expect(await pageOf(all, "a")).toEqual(before);
});

test("what was drifted because of a page still is, whatever else was archived or edited meanwhile", async () => {
  const all = await setup();
  await all.page("detail", "model", "note", ["a", "record:plan:default"]);
  await all.plan([step("s", ["b"])]);
  await all.settle();
  await all.page("a", "discover", "problem-brief", [], { body: "Changed" });
  const reasons = async () =>
    (await snapshotOf(all)).drift.nodes
      .find((n) => n.id === "page:detail")
      ?.driftReasons.map((r) => r.upstreamId);
  expect(await reasons()).toEqual(["page:a"]);
  for (const page of ["a", "b"]) {
    moveTime(1000);
    await drop(all, page);
  }
  moveTime(1000);
  await all.useCases.savePage.upsertPage({
    ...{ slug: "detail", phase: "model", title: "Better title" },
  });
  await bringBack(all, "a");
  expect(await reasons()).toEqual(["page:a"]);
});

test("archiving one chain changes nothing about the results of another", async () => {
  const all = await setup();
  await all.page("faster", "impact", "impact", ["b"]);
  const goal = { kind: "text", text: "It feels fast" };
  await all.useCases.saveRecord.upsertRecord(
    "measures",
    { page: "faster", name: "Speed", goal },
    "speed",
  );
  await all.plan([step("s", ["a"]), step("t", ["b"])]);
  moveTime(1000);
  await all.useCases.runOperation.runOperation("record-result", {
    ...{ measure: "speed", value: "Quick", met: true },
  });
  await all.settle();
  moveTime(1000);
  await drop(all, "a");
  expect(await gapsOf(all, "b")).toEqual([]);
});

test("a step that became other work does not count as done for the chain that it left", async () => {
  const all = await setup();
  await all.plan([step("s", ["a", "b"], open)]);
  await all.settle();
  await drop(all, "a");
  await all.plan([step("s", ["b"], { title: "Something else" })]);
  await bringBack(all, "a");
  expect(await gapsOf(all, "a")).not.toEqual([]);
});

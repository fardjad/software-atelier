/** What connects a problem with its discussion, its model, and the steps of the plan. */
import { describe, expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  allOpenQuestions,
  type Grilling,
  grillingOf,
} from "../src/playbooks/hyperagentic/model/grilling/index.ts";
import { HYPERAGENTIC_PAGE_TEMPLATES } from "../src/playbooks/hyperagentic/model/playbook/index.ts";

import { createTestUseCases } from "./support/atelier.ts";
import { newWorkspace, repositoryOf } from "./support/workspace.ts";

/** An initiative with the problems `slow` and `loud`, which each have a discussion. */
async function setup() {
  const useCases = createTestUseCases(
    repositoryOf(newWorkspace()),
    new InMemoryEventBus(),
    { origin: "cli" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const page of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.deletePages.deletePages({ pages: [page.slug] });
  }
  const page = (
    slug: string,
    phase: string,
    pageType: string,
    dependsOn: readonly string[] = [],
    body = `About ${slug}`,
  ) =>
    useCases.savePage.upsertPage({
      slug,
      phase,
      pageType,
      dependsOn,
      title: `The ${slug} page`,
      summary: "",
      body,
    });
  for (const name of ["slow", "loud"]) {
    await page(name, "discover", "problem-brief");
    await page(`about-${name}`, "discuss", "note", [name]);
  }
  await useCases.reconcile.markArtifactsReconciled();
  const drifted = async () =>
    (await useCases.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id)
      .sort();
  /** Decides about a problem, so that only its steps are left. */
  const decide = async (name: string, needsModel: boolean) => {
    const decision = { ...ACCEPTED, problems: [name] };
    await useCases.saveRecord.upsertRecord(
      "decisions",
      decision,
      `about-it-${name}`,
    );
    const chain = { problem: name, needsModel, needsImpact: false };
    await useCases.saveRecord.upsertRecord("chains", chain, `chain-${name}`);
  };
  return { useCases, page, drifted, decide };
}

const quote = (text: string) => ({ kind: "quote", quote: text });
const DECISION = { title: "Leave it", verdict: "We leave it as it is" };
const ACCEPTED = { ...DECISION, status: "accepted", approval: quote("Yes") };

test("validation warns about a link of a chain that leads nowhere", async () => {
  const { useCases } = await setup();
  await useCases.saveRecord.upsertRecord(
    "chains",
    { problem: "gone" },
    "chain-gone",
  );
  const { validation } = await useCases.readSnapshot.getSnapshot();
  expect(validation.issues).toMatchObject([
    { code: "chain-missing-page", location: "record:chains:chain-gone" },
  ]);
});

test("a new grilling keeps the questions that the earlier ones left open", async () => {
  const { useCases } = await setup();
  const run = async (name: string, input: object = {}) => {
    const { conflicts } = await useCases.runOperation.runOperation(name, {
      page: "slow",
      ...input,
    });
    expect(conflicts).toEqual([]);
  };
  const grilling = async () => {
    const { records } = await useCases.readSnapshot.getSnapshot();
    const found = grillingOf(records, "slow") as Grilling;
    return { ...found, open: allOpenQuestions(found, records) };
  };
  const ask = (...ids: string[]) =>
    run("save-grilling-round", {
      summary: "Asked",
      questions: ids.map((id) => ({ id, title: `Which ${id}?` })),
    });
  await run("start-grilling");
  await ask("one", "two");
  await run("stop-grilling");
  expect((await grilling()).open).toEqual(["one", "two"]);

  const answered = await useCases.readContent.getRecord("questions", "one");
  await useCases.saveRecord.upsertRecord(
    "questions",
    {
      ...answered?.data,
      status: "answered",
      answer: { selectedOptionIds: [], freeText: "A", answeredAt: "2026" },
    },
    "one",
  );
  await run("start-grilling");
  expect((await grilling()).earlierQuestions).toEqual(["two"]);
  await ask("three");
  expect((await grilling()).open).toEqual(["two", "three"]);
  await run("stop-grilling");
  await run("start-grilling");
  expect((await grilling()).earlierQuestions).toEqual(["two", "three"]);
});

describe("what drifts", () => {
  test("a source marks only the pages that name it", async () => {
    const { useCases, page, drifted } = await setup();
    const log = { title: "Log", content: "One" };
    await useCases.saveRecord.upsertRecord("sources", log, "log-file");
    expect(await drifted()).toEqual(["page:loud", "page:slow"]);
    await page("slow", "discover", "problem-brief", ["log-file"]);
    // The other problem has nothing to do with it any more. This one was drifted before.
    expect(await drifted()).toEqual(["page:slow"]);
    await useCases.reconcile.markArtifactsReconciled();
    await useCases.saveRecord.upsertRecord(
      "sources",
      { ...log, content: "Two" },
      "log-file",
    );
    expect(await drifted()).toEqual(["page:slow"]);
  });

  test("a page that nobody has written is never drifted, and starts out aligned", async () => {
    const { page, drifted } = await setup();
    const template = HYPERAGENTIC_PAGE_TEMPLATES.find(
      (t) => t.id === "solution-direction",
    );
    const body = template?.initialBody ?? "";
    expect(body).not.toBe("");
    const save = (text: string, dependsOn = ["slow"]) =>
      page("direction", "discuss", "solution-direction", dependsOn, text);
    const id = "page:direction";
    await save(body, []);
    await page("slow", "discover", "problem-brief", [], "Written later");
    expect(await drifted()).not.toContain(id);
    await save(body);
    await page("slow", "discover", "problem-brief", [], "And corrected");
    expect(await drifted()).not.toContain(id);
    await save("We make it faster");
    expect(await drifted()).not.toContain(id);
    await page("slow", "discover", "problem-brief", [], "Corrected again");
    expect(await drifted()).toContain(id);
  });
});

describe("closing an iteration", () => {
  const SLOW = ["slow", "about-slow", "slow-model"];

  /** A finished plan. Its page names one model, and only `slow` names a source. */
  async function finished() {
    const all = await setup();
    const { useCases, page, decide } = all;
    await decide("slow", true);
    await useCases.saveRecord.upsertRecord(
      "sources",
      { title: "Log" },
      "log-file",
    );
    await page("slow", "discover", "problem-brief", ["log-file"]);
    await page("slow-model", "model", "note", ["about-slow"]);
    await page("loud-model", "model", "note", ["about-loud"]);
    await page("the-plan", "plan", "executable-plan", ["slow-model"]);
    await page("on-plan", "plan", "note", [
      "loud-model",
      "record:plan:default",
    ]);
    const step = { id: "a", title: "A", status: "done", carriesOut: ["slow"] };
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [step],
    });
    await useCases.reconcile.markArtifactsReconciled();
    return { ...all, step };
  }

  test("marks nothing that stays, and keeps what was drifted", async () => {
    const { useCases, page, drifted } = await finished();
    await page("index", "discuss", "note");
    await useCases.reconcile.markArtifactsReconciled();
    await page("loud", "discover", "problem-brief", [], "Changed");
    const before = ["page:about-loud", "page:index"];
    expect(await drifted()).toEqual(before);
    await useCases.archive.archive({ pages: SLOW, summary: "First" });
    expect(await drifted()).toEqual(before);
    // The new dependencies count from now on.
    await useCases.saveRecord.upsertRecord(
      "sources",
      { title: "Log", content: "New" },
      "log-file",
    );
    expect(await drifted()).toEqual([...before, "page:loud"].sort());
  });

  test("a drift ends if only a page that leaves caused it", async () => {
    const { useCases, page, drifted } = await finished();
    await page("index", "discuss", "note");
    await useCases.reconcile.markArtifactsReconciled();
    await page("slow", "discover", "problem-brief", ["log-file"], "Changed");
    expect(await drifted()).toEqual(["page:about-slow", "page:index"]);
    await useCases.reconcile.markArtifactsReconciled(["page:about-slow"]);
    await useCases.archive.archive({ pages: SLOW, summary: "First" });
    expect(await drifted()).toEqual([]);
  });

  test("the steps that it moves do not count as a change of the plan", async () => {
    for (const wasDrifted of [false, true]) {
      const { useCases, step, drifted } = await finished();
      if (wasDrifted) {
        await useCases.saveRecord.upsertRecord("plan", {
          title: "P",
          intent: "Something else",
          steps: [step],
        });
      }
      expect((await drifted()).includes("page:on-plan")).toBe(wasDrifted);
      await useCases.archive.archive({ pages: ["the-plan"], summary: "First" });
      const plan = await useCases.readContent.getRecord("plan", "default");
      expect(plan?.data.steps).toEqual([]);
      expect((await drifted()).includes("page:on-plan")).toBe(wasDrifted);
    }
  });
});

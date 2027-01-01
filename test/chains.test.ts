/** What connects a problem with its discussion, its model, and the steps of the plan. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot } from "../src/client.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { PAGE_STATE_HELP } from "../src/infrastructure/web-ui/components/HoverTip.tsx";
import {
  type AlignmentEvalContext,
  type AlignmentPolicy,
  deriveAddablePages,
  derivePageGrouping,
  type Page,
} from "../src/model/index.ts";
import { DecisionProblems } from "../src/playbooks/hyperagentic/infrastructure/web-ui/decisions/decision-problems.tsx";
import type { Decision } from "../src/playbooks/hyperagentic/model/decisions/index.ts";
import {
  allOpenQuestions,
  type Grilling,
  grillingOf,
} from "../src/playbooks/hyperagentic/model/grilling/index.ts";
import {
  HYPERAGENTIC_COLLECTIONS,
  HYPERAGENTIC_PAGE_TEMPLATES,
} from "../src/playbooks/hyperagentic/model/playbook/index.ts";

import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** An initiative with the problems `slow` and `loud`, which each have a discussion. */
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-chains-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const open = (origin: "browser" | "cli") =>
    createTestUseCases(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      events,
      { origin },
    );
  const useCases = open("cli");
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const page of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.savePage.deletePage(page.slug);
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
  const warnings = async () =>
    (await useCases.readSnapshot.getSnapshot()).validation.issues
      .filter((i) =>
        [
          "chain-missing-page",
          "no-work-without-problem",
          "plan-names-no-page",
        ].includes(i.code),
      )
      .map((i) => [i.code, i.location])
      .sort();
  /** Decides about a problem, so that only its steps are left. */
  const decide = async (name: string, needsModel: boolean) => {
    const decision = { ...ACCEPTED, problems: [name] };
    await useCases.saveRecord.upsertRecord(
      "decisions",
      decision,
      `about-it-${name}`,
    );
    const chain = { problem: name, needsModel };
    await useCases.saveRecord.upsertRecord("chains", chain, `chain-${name}`);
  };
  return {
    useCases,
    browser: open("browser"),
    page,
    drifted,
    warnings,
    decide,
  };
}

const quote = (text: string) => ({ kind: "quote", quote: text });
const DECISION = { title: "Leave it", verdict: "We leave it as it is" };
const ACCEPTED = { ...DECISION, status: "accepted", approval: quote("Yes") };

describe("the links of a chain", () => {
  test("a record says whether a problem needs a model, and nothing drifts", async () => {
    const { useCases, page, drifted } = await setup();
    // The link to the problem is in the text, so its slug alone would name the record too.
    await page("list", "discuss", "note", ["slow"], "See [it](page:slow).");
    await useCases.reconcile.markArtifactsReconciled();
    const save = (needsModel: boolean) =>
      useCases.saveRecord.upsertRecord(
        "chains",
        { problem: "slow", needsModel },
        "chain-slow",
      );
    expect((await save(true)).data).toMatchObject({
      id: "chain-slow",
      problem: "slow",
      needsModel: true,
    });
    expect(await drifted()).toEqual([]);
    await save(false);
    expect(await drifted()).toEqual([]);
  });

  test("a problem never gets two records", async () => {
    const { useCases } = await setup();
    for (const id of ["slow", "chain-loud", undefined]) {
      await expect(
        useCases.saveRecord.upsertRecord("chains", { problem: "slow" }, id),
      ).rejects.toThrow('needs the id "chain-slow"');
    }
  });

  test("records without the new fields keep their fingerprint", () => {
    const contentOf = (id: string, data: object) =>
      HYPERAGENTIC_COLLECTIONS.find((c) => c.id === id)?.contentOf?.({
        ...data,
      });
    const decision = { title: "A", verdict: "B", rationale: "C" };
    expect(JSON.stringify(contentOf("decisions", decision))).toBe(
      JSON.stringify(decision),
    );
    const step = { id: "a", title: "A", description: "", acceptance: ["x"] };
    expect(
      JSON.stringify(contentOf("plan", { title: "P", steps: [step] })),
    ).toBe(JSON.stringify({ title: "P", steps: [step] }));
  });

  test("what depends on a decision or on the plan drifts if a link changes", async () => {
    const { useCases, page, drifted } = await setup();
    await useCases.saveRecord.upsertRecord("decisions", ACCEPTED, "dec-one");
    const plan = {
      title: "P",
      steps: [{ id: "a", title: "A" }] as object[],
    };
    await useCases.saveRecord.upsertRecord("plan", plan);
    await page("note-one", "plan", "note", ["dec-one"]);
    await page("note-two", "plan", "note", ["record:plan:default"]);
    await useCases.reconcile.markArtifactsReconciled();

    await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...ACCEPTED, problems: ["slow"] },
      "dec-one",
    );
    expect(await drifted()).toEqual(["page:note-one"]);
    await useCases.reconcile.markArtifactsReconciled();
    await useCases.saveRecord.upsertRecord("plan", {
      ...plan,
      steps: [{ id: "a", title: "A", carriesOut: ["slow"] }],
    });
    expect(await drifted()).toContain("page:note-two");
  });

  test("validation warns about links that lead nowhere or are missing", async () => {
    const { useCases, page, warnings } = await setup();
    await page("the-plan", "plan", "executable-plan");
    const step = { id: "a", title: "A" };
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [step],
    });
    await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...ACCEPTED, noWork: true },
      "dec-one",
    );
    expect(await warnings()).toEqual([
      ["no-work-without-problem", "record:decisions:dec-one"],
      ["plan-names-no-page", "record:plan:default"],
    ]);

    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [
        { ...step, carriesOut: ["slow", "gone"] },
        // A review can leave its pages out.
        { id: "r", title: "R" },
      ],
    });
    await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...DECISION, problems: ["slow", "gone"] },
      "dec-one",
    );
    await useCases.saveRecord.upsertRecord(
      "chains",
      { problem: "gone" },
      "chain-gone",
    );
    expect(await warnings()).toEqual([
      ["chain-missing-page", "record:chains:chain-gone"],
      ["chain-missing-page", "record:decisions:dec-one"],
      ["chain-missing-page", "record:plan:default:a"],
    ]);
  });

  test("validation does not warn about a page that is in an iteration", async () => {
    const { useCases, page, warnings, decide } = await setup();
    await page("the-plan", "plan", "executable-plan");
    await decide("slow", false);
    const step = { id: "a", title: "A", carriesOut: ["slow"] };
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [{ ...step, status: "done" }],
    });
    await useCases.reconcile.markArtifactsReconciled();
    await useCases.closeIteration.closeIteration("First", [
      "slow",
      "about-slow",
    ]);
    expect(await useCases.readContent.getPage("slow")).toBeNull();
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [step],
    });
    await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...DECISION, problems: ["slow"] },
      "dec-one",
    );
    await useCases.saveRecord.upsertRecord(
      "chains",
      { problem: "slow" },
      "chain-slow",
    );
    expect(await warnings()).toEqual([]);
  });
});

describe("a decision not to act", () => {
  test("adding it to an accepted decision needs an approval of its own", async () => {
    const { useCases, browser } = await setup();
    const save = async (data: object, by = useCases) =>
      (
        await by.saveRecord.upsertRecord(
          "decisions",
          { ...DECISION, ...data },
          "d",
        )
      ).data;
    const { approval } = await save(ACCEPTED);
    const noWork = { problems: ["slow"], noWork: true };

    await expect(save(noWork)).rejects.toThrow("Only the user decides");
    // The approval of the verdict is from before this.
    await expect(
      save({ ...noWork, noWorkApproval: quote("Yes") }),
    ).rejects.toThrow("needs a new one");
    await expect(
      save({ ...noWork, noWorkApproval: { kind: "button" } }),
    ).rejects.toThrow("Only the user");

    const saved = await save({ ...noWork, noWorkApproval: quote("Drop it") });
    expect(saved).toMatchObject({
      approval,
      noWorkApproval: { quote: "Drop it" },
    });
    // Saving it again keeps it, and so does another problem less.
    expect((await save(noWork)).noWorkApproval).toEqual(saved.noWorkApproval);

    const both = { problems: ["slow", "loud"], noWork: true };
    await expect(save(both)).rejects.toThrow("Only the user decides");
    await expect(
      save({ ...both, noWorkApproval: quote("Drop it") }),
    ).rejects.toThrow("needs a new one");
    await save({ ...both, noWorkApproval: quote("That one too") });

    // Without `noWork`, a problem is only a link. Setting it again needs a new approval.
    const link = await save({ problems: ["slow"] });
    expect(link.noWorkApproval).toBeUndefined();
    await expect(save(noWork)).rejects.toThrow("Only the user decides");
    const clicked = await save(
      { ...noWork, noWorkApproval: { kind: "button" } },
      browser,
    );
    expect(clicked.noWorkApproval).toMatchObject({ kind: "button" });
  });

  test("accepting a decision also approves that it needs no work", async () => {
    const { useCases, browser } = await setup();
    const noWork = { ...DECISION, problems: ["slow"], noWork: true };
    await useCases.saveRecord.upsertRecord("decisions", noWork, "d");
    const { data } = await browser.saveRecord.upsertRecord(
      "decisions",
      { ...noWork, status: "accepted", approval: { kind: "button" } },
      "d",
    );
    expect(data).toMatchObject({ status: "accepted", noWork: true });
    expect(data.noWorkApproval).toBeUndefined();
    // So does the approval of a new verdict.
    const changed = await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...noWork, verdict: "Never", approval: quote("Never do it") },
      "d",
    );
    expect(changed.data).toMatchObject({ status: "accepted", noWork: true });
  });

  test("the card says it before the user accepts the decision", async () => {
    const { useCases } = await setup();
    const snapshot =
      (await useCases.readSnapshot.getSnapshot()) as unknown as ClientSnapshot;
    const show = (decision: object) =>
      renderToStaticMarkup(
        createElement(DecisionProblems, {
          snapshot,
          decision: decision as Decision,
        }),
      );
    const noWork = { problems: ["slow", "loud"], noWork: true };
    const proposed = show({ ...noWork, status: "proposed" });
    expect(proposed).toContain("The slow page");
    expect(proposed).toContain("The loud page");
    expect(proposed).toContain(
      "If you accept this, it ends the chains of these problems.",
    );
    expect(show({ ...noWork, status: "accepted" })).toContain(
      "This ended the chains of these problems without work.",
    );
    const link = show({ problems: ["slow"], status: "proposed" });
    expect(link).toContain("The slow page");
    expect(link).not.toContain("If you accept this");
    expect(show({ status: "proposed" })).toBe("");
  });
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
  test("a changed problem marks only its own discussion", async () => {
    const { page, drifted } = await setup();
    await page("slow", "discover", "problem-brief", [], "It takes a minute");
    expect(await drifted()).toEqual(["page:about-slow"]);
  });

  test("a page that names no page of the phase before depends on all of them", async () => {
    const { useCases, page, drifted } = await setup();
    await page("index", "discuss", "note");
    // A page of its own phase does not say what it builds on in Discover.
    await page("summary", "discuss", "note", ["about-slow"]);
    await useCases.reconcile.markArtifactsReconciled();
    await page("slow", "discover", "problem-brief", [], "It takes a minute");
    expect(await drifted()).toEqual([
      "page:about-slow",
      "page:index",
      "page:summary",
    ]);
  });

  test("a page that names its pages does not depend on others that it links to", async () => {
    const { useCases, page, drifted } = await setup();
    await useCases.saveRecord.upsertRecord("decisions", ACCEPTED, "dec-one");
    await page("other-model", "model", "note", ["about-loud"]);
    const links =
      "Unlike [loud](page:loud), [this](page:other-model), and dec-one";
    await page("about-slow", "discuss", "note", ["slow"], links);
    await page("model", "model", "note", ["about-slow"], links);
    await useCases.reconcile.markArtifactsReconciled();

    await page("loud", "discover", "problem-brief", [], "Changed");
    await page("other-model", "model", "note", ["about-loud"], "Changed");
    expect(await drifted()).toEqual(["page:about-loud"]);
    await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...ACCEPTED, rationale: "Changed" },
      "dec-one",
    );
    expect(await drifted()).toEqual([
      "page:about-loud",
      "page:about-slow",
      "page:model",
    ]);
  });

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

  test("a one-way door marks the models of its problems, and the plan", async () => {
    const { useCases, page, drifted } = await setup();
    await page("both", "discuss", "note", ["slow", "loud"]);
    await page("slow-model", "model", "note", ["about-slow"]);
    await page("loud-model", "model", "note", ["about-loud"]);
    await page("shared-model", "model", "note", ["both"]);
    await page("shared-loud", "model", "note", ["both", "loud"]);
    await page("the-plan", "plan", "executable-plan", ["slow-model"]);
    await useCases.reconcile.markArtifactsReconciled();
    const door = { ...ACCEPTED, reversalCost: "one-way" };
    await useCases.saveRecord.upsertRecord(
      "decisions",
      { ...door, problems: ["slow"] },
      "dec-one",
    );
    expect(await drifted()).toEqual([
      "page:shared-model",
      "page:slow-model",
      "page:the-plan",
    ]);
    await useCases.saveRecord.upsertRecord("decisions", door, "dec-one");
    expect(await drifted()).toContain("page:loud-model");
  });

  test("a page that nobody has written is never drifted, and starts out aligned", async () => {
    const { page, drifted } = await setup();
    const template = HYPERAGENTIC_PAGE_TEMPLATES.find(
      (t) => t.id === "solution-measures",
    );
    const body = template?.initialBody ?? "";
    expect(body).not.toBe("");
    const save = (text: string, dependsOn = ["slow"]) =>
      page("measures", "discuss", "solution-measures", dependsOn, text);
    const id = "page:measures";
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
    await useCases.closeIteration.closeIteration("First", SLOW);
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
    await useCases.closeIteration.closeIteration("First", SLOW);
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
      await useCases.closeIteration.closeIteration("First", ["the-plan"]);
      const plan = await useCases.readContent.getRecord("plan", "default");
      expect(plan?.data.steps).toEqual([]);
      expect((await drifted()).includes("page:on-plan")).toBe(wasDrifted);
    }
  });
});

describe("page states", () => {
  const step = (
    id: string,
    carriesOut: readonly string[],
    status = "done",
  ) => ({
    id,
    title: id,
    carriesOut,
    status,
  });

  /** Both problems have a decision and need no model. */
  async function decided() {
    const all = await setup();
    const { useCases, page, decide } = all;
    await decide("slow", false);
    await decide("loud", false);
    await page("the-plan", "plan", "executable-plan");
    await page("idea", "discuss", "note", ["slow", "loud"]);
    await page("notes", "plan", "note", ["the-plan"]);
    const plan = (steps: readonly object[], more: object = {}) =>
      useCases.saveRecord.upsertRecord("plan", { title: "P", steps, ...more });
    const states = async () => {
      await useCases.reconcile.markArtifactsReconciled();
      return (await useCases.readSnapshot.getSnapshot()).pageStates;
    };
    return { ...all, plan, states };
  }

  test("a page in a chain follows its chain, and one in two the slower one", async () => {
    const { useCases, page, plan, states } = await decided();
    expect(await states()).toMatchObject({
      slow: "open",
      "about-slow": "open",
      idea: "open",
    });
    await plan([step("a", ["slow"]), step("b", ["loud"], "pending")]);
    expect(await states()).toMatchObject({
      slow: "settled",
      "about-slow": "settled",
      loud: "aligned",
      "about-loud": "aligned",
      idea: "aligned",
      "the-plan": "aligned",
    });
    await useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which?", phase: "discuss", status: "open" },
      "q-loud",
    );
    const shown = "[[hyperagentic:question:q-loud]]";
    await page("about-loud", "discuss", "note", ["loud"], shown);
    expect(await states()).toMatchObject({
      slow: "settled",
      loud: "open",
      idea: "open",
    });
  });

  test("a page without a chain follows the steps that name it", async () => {
    const { page, plan, states } = await decided();
    await plan([step("a", ["slow", "loud"])]);
    expect(await states()).toMatchObject({ slow: "settled", notes: "open" });
    await plan([step("a", ["slow", "loud"]), step("n", ["notes"], "pending")]);
    expect(await states()).toMatchObject({ slow: "settled", notes: "aligned" });
    await plan([step("a", ["slow", "loud"]), step("n", ["notes"])]);
    expect(await states()).toMatchObject({ notes: "settled" });
    // A review of this work belongs to it.
    const review = {
      id: "r",
      title: "R",
      role: "hyperagentic.reviewer",
      dependsOn: ["n"],
    };
    await plan([step("a", ["slow", "loud"]), step("n", ["notes"]), review]);
    expect(await states()).toMatchObject({ notes: "aligned" });
    await plan([step("n", ["notes"])]);
    await page("notes", "plan", "note", ["the-plan"], " ");
    expect(await states()).toMatchObject({ notes: "open" });
  });

  test("a drifted page is open", async () => {
    const { useCases, page, plan, states } = await decided();
    await plan([step("n", ["notes"])]);
    expect((await states()).notes).toBe("settled");
    await page("the-plan", "plan", "executable-plan", [], "Changed");
    expect((await useCases.readSnapshot.getSnapshot()).pageStates.notes).toBe(
      "open",
    );
  });

  test("the page of the plan waits for its own measures", async () => {
    const { useCases, plan, states } = await decided();
    const page = async () => (await states())["the-plan"];
    const record = (id: string, observed = "Yes") =>
      useCases.saveRecord.upsertRecord(
        "measures",
        { id, name: id, target: "", observed, status: "met" },
        id,
      );
    expect(await page()).toBe("open");
    await plan([step("a", ["slow"], "pending")]);
    expect(await page()).toBe("aligned");
    const measures = [{ id: "speed", name: "Speed" }];
    await plan([step("a", ["slow"])], { measures });
    await record("from-an-older-plan");
    expect(await page()).toBe("aligned");
    // The chains do not wait for it.
    expect((await states()).slow).toBe("settled");
    await record("speed", "");
    expect(await page()).toBe("aligned");
    await record("speed");
    expect(await page()).toBe("settled");
  });

  test("the page of a new plan does not count the steps of the last one", async () => {
    const { plan, states } = await decided();
    const page = async (
      steps: object[],
      archivedSteps: object[],
      measures: object[] = [],
    ) => {
      await plan(steps, { archivedSteps, measures });
      return (await states())["the-plan"];
    };
    const old = step("a", ["slow"]);
    expect(await page([], [old])).toBe("settled");
    // Older versions only saved this.
    const measures = [{ id: "speed", name: "Speed" }];
    expect(await page([], [{ ...old, inIteration: true }], measures)).toBe(
      "open",
    );
    expect(
      await page(
        [],
        [{ ...old, inIteration: true, planInIteration: true }],
        measures,
      ),
    ).toBe("open");
    // A review opened this step again after it was archived.
    expect(
      await page([{ ...old, status: "pending", inIteration: true }], []),
    ).toBe("aligned");
  });
});

test("the help about page states follows the same rules in the words of Core", () => {
  const help = JSON.stringify(PAGE_STATE_HELP);
  expect(help).not.toMatch(/chain/i);
  expect(PAGE_STATE_HELP.aligned.body).toContain("planned, but not done");
  expect(PAGE_STATE_HELP.settled.body).toContain("is done");
});

describe("groups of pages", () => {
  const step = (
    id: string,
    carriesOut: readonly string[],
    status = "done",
  ) => ({
    id,
    title: `Step ${id}`,
    carriesOut,
    status,
  });

  test("each problem is a group with its pages, steps, state, and first gap", async () => {
    const { useCases, page, decide } = await setup();
    const groups = async () => {
      const { pageGrouping } = await useCases.readSnapshot.getSnapshot();
      expect(pageGrouping?.label).toBe("By problem");
      return Object.fromEntries(
        pageGrouping?.groups.map((g) => [g.id, g]) ?? [],
      );
    };
    await decide("slow", false);
    await page("both", "discuss", "note", ["slow", "loud"]);
    await useCases.reconcile.markArtifactsReconciled();
    expect(await groups()).toMatchObject({
      slow: { state: "open", gap: "No steps in the plan yet", links: [] },
      loud: { state: "open", gap: "No accepted decision yet" },
    });
    const steps = [step("a", ["slow"]), step("b", ["both"], "pending")];
    await useCases.saveRecord.upsertRecord("plan", { title: "P", steps });
    const { slow, loud } = await groups();
    expect(slow).toMatchObject({ state: "aligned", gap: "1 of 2 steps done" });
    expect(slow?.pages[0]).toBe("slow");
    expect([...(slow?.pages ?? [])].sort()).toEqual([
      "about-slow",
      "both",
      "slow",
    ]);
    expect(loud?.pages).toContain("both");
    expect(slow?.links).toEqual([
      { id: "a", title: "Step a", done: true },
      { id: "b", title: "Step b", done: false },
    ]);

    await page("the-plan", "plan", "executable-plan");
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: steps.map((s) => ({ ...s, status: "done" })),
    });
    await useCases.reconcile.markArtifactsReconciled();
    const finished = (await groups()).slow;
    expect(finished?.state).toBe("settled");
    expect(finished).not.toHaveProperty("gap");
    expect(finished?.links[0]?.page).toBe("the-plan");
  });

  test("pages that nothing needs can be archived although they are not settled", async () => {
    const { useCases, page } = await setup();
    const addable = async () =>
      [...(await useCases.readSnapshot.getSnapshot()).addablePages].sort();
    await page("the-plan", "plan", "executable-plan");
    await page("idea", "plan", "note");
    await page("named", "plan", "note");
    await page("log", "discuss", "decision-log");
    const plan = (...steps: object[]) =>
      useCases.saveRecord.upsertRecord("plan", { title: "P", steps });
    // The decision log is about no problem.
    const others = (await addable()).filter(
      (slug) => !["idea", "named", "the-plan"].includes(slug),
    );
    expect(others).toEqual(expect.arrayContaining(["log"]));
    expect(others).not.toContain("slow");
    expect(others).not.toContain("about-slow");
    await plan(step("a", ["named"], "pending"));
    expect(await addable()).toEqual([...others, "idea"].sort());
    // A review opened a step again that an iteration has.
    await plan({ ...step("a", ["named"], "pending"), inIteration: true });
    expect(await addable()).toEqual([...others, "idea"].sort());
    await plan(step("a", ["slow"]));
    expect(await addable()).toEqual([...others, "idea", "named"].sort());
  });
});

describe("Core and the groups of a Playbook", () => {
  const pages = ["a", "b", "log"].map(
    (slug) =>
      ({
        slug,
        pageType: slug === "log" ? "log" : "note",
        dependsOn: [],
      }) as unknown as Page,
  );
  const ctx = {
    pages,
    drift: { nodes: [] },
    records: {},
    iterations: [],
    playbook: { templates: [{ id: "log", archivePolicy: "keep-living" }] },
  } as unknown as AlignmentEvalContext;

  test("without these functions there is no grouping, and nothing can be added", () => {
    expect(derivePageGrouping(undefined, ctx)).toBeNull();
    expect(derivePageGrouping({}, ctx)).toBeNull();
    expect(deriveAddablePages({}, ctx, {})).toEqual([]);
  });

  test("Core leaves out pages that are missing, are settled, or always stay", () => {
    const group = { id: "a", pages: ["a", "gone"], state: "open", links: [] };
    const policy = {
      groupPages: () => ({ label: "By customer", groups: [group] }),
      listAddablePages: () => ["a", "b", "log", "gone"],
    } as unknown as AlignmentPolicy;
    expect(derivePageGrouping(policy, ctx)?.groups[0]?.pages).toEqual(["a"]);
    expect(deriveAddablePages(policy, ctx, { b: "settled" })).toEqual(["a"]);
  });
});

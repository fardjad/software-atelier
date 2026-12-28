/** What connects a problem with its discussion, its model, and the steps of the plan. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AtelierService } from "./application/atelier-service.ts";
import type { ClientSnapshot } from "./client.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "./infrastructure/persistence/filesystem-repository.ts";
import { HYPERAGENTIC_COLLECTIONS } from "./playbooks/hyperagentic/collections.ts";
import { DecisionProblems } from "./playbooks/hyperagentic/decision-problems.tsx";
import {
  allOpenQuestions,
  grillingOf,
} from "./playbooks/hyperagentic/grilling-state.ts";
import type { Decision, Grilling } from "./playbooks/hyperagentic/schemas.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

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
    new AtelierService(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      events,
      { playbooks: EMBEDDED_PLAYBOOK_BUNDLES, origin },
    );
  const service = open("cli");
  await service.createInitiative({ title: "A" });
  for (const page of (await service.getSnapshot()).pages) {
    await service.deletePage(page.slug);
  }
  const page = (
    slug: string,
    phase: string,
    pageType: string,
    dependsOn: readonly string[] = [],
    body = `About ${slug}`,
  ) =>
    service.upsertPage({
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
  await service.markArtifactsReconciled();
  const drifted = async () =>
    (await service.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id)
      .sort();
  const warnings = async () =>
    (await service.getSnapshot()).validation.issues
      .filter((i) =>
        [
          "chain-missing-page",
          "no-work-without-problem",
          "plan-names-no-page",
        ].includes(i.code),
      )
      .map((i) => [i.code, i.location])
      .sort();
  return { service, browser: open("browser"), page, drifted, warnings };
}

const quote = (text: string) => ({ kind: "quote", quote: text });
const DECISION = { title: "Leave it", verdict: "We leave it as it is" };
const ACCEPTED = { ...DECISION, status: "accepted", approval: quote("Yes") };

describe("the links of a chain", () => {
  test("a record says whether a problem needs a model, and nothing drifts", async () => {
    const { service, page, drifted } = await setup();
    // The link to the problem is in the text, so its slug alone would name the record too.
    await page("list", "discuss", "note", ["slow"], "See [it](page:slow).");
    await service.markArtifactsReconciled();
    const save = (needsModel: boolean) =>
      service.upsertRecord(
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
    const { service } = await setup();
    for (const id of ["slow", "chain-loud", undefined]) {
      await expect(
        service.upsertRecord("chains", { problem: "slow" }, id),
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
    const { service, page, drifted } = await setup();
    await service.upsertRecord("decisions", ACCEPTED, "dec-one");
    const plan = {
      title: "P",
      steps: [{ id: "a", title: "A" }] as object[],
    };
    await service.upsertRecord("plan", plan);
    await page("note-one", "plan", "note", ["dec-one"]);
    await page("note-two", "plan", "note", ["record:plan:default"]);
    await service.markArtifactsReconciled();

    await service.upsertRecord(
      "decisions",
      { ...ACCEPTED, problems: ["slow"] },
      "dec-one",
    );
    expect(await drifted()).toEqual(["page:note-one"]);
    await service.markArtifactsReconciled();
    await service.upsertRecord("plan", {
      ...plan,
      steps: [{ id: "a", title: "A", carriesOut: ["slow"] }],
    });
    expect(await drifted()).toContain("page:note-two");
  });

  test("validation warns about links that lead nowhere or are missing", async () => {
    const { service, page, warnings } = await setup();
    await page("the-plan", "plan", "executable-plan");
    const step = { id: "a", title: "A" };
    await service.upsertRecord("plan", { title: "P", steps: [step] });
    await service.upsertRecord(
      "decisions",
      { ...ACCEPTED, noWork: true },
      "dec-one",
    );
    expect(await warnings()).toEqual([
      ["no-work-without-problem", "record:decisions:dec-one"],
      ["plan-names-no-page", "record:plan:default"],
    ]);

    await service.upsertRecord("plan", {
      title: "P",
      steps: [
        { ...step, carriesOut: ["slow", "gone"] },
        // A review can leave its pages out.
        { id: "r", title: "R" },
      ],
    });
    await service.upsertRecord(
      "decisions",
      { ...DECISION, problems: ["slow", "gone"] },
      "dec-one",
    );
    await service.upsertRecord("chains", { problem: "gone" }, "chain-gone");
    expect(await warnings()).toEqual([
      ["chain-missing-page", "record:chains:chain-gone"],
      ["chain-missing-page", "record:decisions:dec-one"],
      ["chain-missing-page", "record:plan:default:a"],
    ]);
  });

  test("validation does not warn about a page that is in an iteration", async () => {
    const { service, page, warnings } = await setup();
    await page("the-plan", "plan", "executable-plan");
    const step = { id: "a", title: "A", carriesOut: ["slow"] };
    await service.upsertRecord("plan", {
      title: "P",
      steps: [{ ...step, status: "done" }],
    });
    await service.markArtifactsReconciled();
    await service.closeIteration("First", ["slow"]);
    expect(await service.getPage("slow")).toBeNull();
    await service.upsertRecord("plan", { title: "P", steps: [step] });
    await service.upsertRecord(
      "decisions",
      { ...DECISION, problems: ["slow"] },
      "dec-one",
    );
    await service.upsertRecord("chains", { problem: "slow" }, "chain-slow");
    expect(await warnings()).toEqual([]);
  });
});

describe("a decision not to act", () => {
  test("adding it to an accepted decision needs an approval of its own", async () => {
    const { service, browser } = await setup();
    const save = async (data: object, by = service) =>
      (await by.upsertRecord("decisions", { ...DECISION, ...data }, "d")).data;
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
    const { service, browser } = await setup();
    const noWork = { ...DECISION, problems: ["slow"], noWork: true };
    await service.upsertRecord("decisions", noWork, "d");
    const { data } = await browser.upsertRecord(
      "decisions",
      { ...noWork, status: "accepted", approval: { kind: "button" } },
      "d",
    );
    expect(data).toMatchObject({ status: "accepted", noWork: true });
    expect(data.noWorkApproval).toBeUndefined();
    // So does the approval of a new verdict.
    const changed = await service.upsertRecord(
      "decisions",
      { ...noWork, verdict: "Never", approval: quote("Never do it") },
      "d",
    );
    expect(changed.data).toMatchObject({ status: "accepted", noWork: true });
  });

  test("the card says it before the user accepts the decision", async () => {
    const { service } = await setup();
    const snapshot = (await service.getSnapshot()) as unknown as ClientSnapshot;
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
  const { service } = await setup();
  const run = async (name: string, input: object = {}) => {
    const { conflicts } = await service.runOperation(name, {
      page: "slow",
      ...input,
    });
    expect(conflicts).toEqual([]);
  };
  const grilling = async () => {
    const { records } = await service.getSnapshot();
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

  const answered = await service.getRecord("questions", "one");
  await service.upsertRecord(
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

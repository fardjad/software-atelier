import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { createAtelierAppWithExtensions } from "../src/infrastructure/web-server/server.ts";
import {
  PhaseOutline,
  type PhaseOutlineProps,
} from "../src/infrastructure/web-ui/components/PhaseOutline.tsx";
import { registerPlaybookClient } from "../src/infrastructure/web-ui/extending/block-registry.ts";
import { driftToReconcile, inboxKindOf } from "../src/model/index.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import {
  GrillingStatus,
  grillingSectionMarks,
} from "../src/playbooks/hyperagentic/infrastructure/web-ui/grilling/grilling-status.tsx";
import {
  changesOf,
  GRILLING_MARK,
  type Grilling,
  markedByGrilling,
  pagesWithOpenQuestions,
} from "../src/playbooks/hyperagentic/model/grilling/index.ts";
import type { PlanStep } from "../src/playbooks/hyperagentic/model/plans/index.ts";
import { PLAYBOOK_ID } from "../src/playbooks/hyperagentic/model/playbook/index.ts";

import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function setup(pageType = "note") {
  const dir = await mkdtemp(join(tmpdir(), "atelier-grilling-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
    { origin: "browser" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { app } = await createAtelierAppWithExtensions({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const edit = (body: string) =>
    useCases.savePage.upsertPage({
      slug: "login",
      phase: "plan",
      pageType,
      title: "Login",
      summary: "",
      body,
    });
  await edit("Text");
  const post = async (path: string, body: object = {}) =>
    (
      await app.request(`/api/initiatives/a/playbooks/hyperagentic/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
    ).status;
  /** Does the next round like an agent, and returns what it was asked to do. */
  const round = async (input: object = {}, save = true) => {
    const claimed = await useCases.claimTasks.claimNext();
    if (!claimed) return null;
    const item = claimed.tasks[0];
    if (save) {
      const { conflicts } = await useCases.runOperation.runOperation(
        "save-grilling-round",
        {
          page: "login",
          summary: "Looked at it",
          ...input,
        },
      );
      expect(conflicts).toEqual([]);
    }
    await useCases.finishTasks.finish({
      taskIds: claimed.tasks.map((t) => t.id),
      claimId: claimed.claimId,
      result: "done",
      summary: "Done",
    });
    return item?.message ?? "";
  };
  const state = async () =>
    (await useCases.readContent.getRecord("grillings", "grill-login"))
      ?.data as unknown as Grilling;
  const isDrifted = async () =>
    (await useCases.readSnapshot.getSnapshot()).drift.nodes.find(
      (n) => n.id === "record:grillings:grill-login",
    )?.drifted;
  return { app, useCases, post, edit, round, state, isDrifted };
}

const question = (id: string) => ({ id, title: `Which ${id}?` });

test("a grilling waits for all answers and ends when a fresh agent finds nothing", async () => {
  const { useCases, post, edit, round, state, isDrifted } = await setup();
  expect(await post("grillings", { page: "login", note: "The errors" })).toBe(
    201,
  );
  expect(await post("grillings", { page: "login" })).toBe(409);

  const first = await round({ questions: [question("q1"), question("q2")] });
  expect(first).toContain("The user wants you to look at this: The errors");
  await post("questions/q1/answer", { freeText: "A" });
  expect(await round()).toBeNull();
  await post("questions/q2/answer", { freeText: "B" });

  // One task has both answers, and nobody gets them a second time.
  await edit("With the answers");
  const second = await round({ found: ["A gap, corrected"] });
  expect(second).toContain("Which q1? (question q1): A");
  expect(second).toContain("Which q2? (question q2): B");

  const fresh = await round({
    found: ["The page forgets the timeout"],
    questions: [question("q3")],
  });
  expect(fresh).toContain("with fresh eyes");
  await post("questions/q3/answer", { freeText: "C" });
  const third = await round();
  expect(third).toContain("The page forgets the timeout");
  expect(third).toContain("Which q3? (question q3): C");
  expect(await round()).toContain("with fresh eyes");
  expect(await round()).toBeNull();
  const { status, rounds } = await state();
  expect(status).toBe("clear");
  expect(rounds.map((r) => r.by)).toEqual([
    "interview",
    "interview",
    "fresh",
    "interview",
    "fresh",
  ]);

  expect(await isDrifted()).toBe(false);
  await edit("Changed later");
  expect(await isDrifted()).toBe(true);
  expect((await useCases.readSnapshot.getSnapshot()).validation.issues).toEqual(
    [],
  );
});

test("a grilling stops at its limit, after one round, or when the user says so", async () => {
  const { post, round, state } = await setup();
  await post("grillings", { page: "login", maxRounds: 2 });
  await round({ found: ["One"] });
  await round({ found: ["Two"] });
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ status: "stopped", reason: "limit" });

  await post("grillings", { page: "login", repeat: false });
  await round({ questions: [question("q1")] });
  expect(await state()).toMatchObject({ reason: "one-round" });
  // The grilling is over, so the answer is work of its own again.
  await post("questions/q1/answer", { freeText: "A" });
  expect(await round({}, false)).toStartWith("A\n");

  await post("grillings", { page: "login" });
  expect(await post("grillings/login/stop")).toBe(201);
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ reason: "user" });

  await post("grillings", { page: "login" });
  await round({}, false);
  expect(await state()).toMatchObject({ status: "stopped", reason: "agent" });
});

test("small points are corrected once, and the grilling is clear then", async () => {
  const { post, round, state } = await setup();
  await post("grillings", { page: "login" });
  await round({ found: ["One"] });
  expect(await round({ minor: ["A missing row"] })).toContain("`minor`");
  const correction = await round({ minor: ["A missing row"] });
  expect(correction).toContain("only found small points");
  expect(correction).toContain("- A missing row");
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ status: "clear" });

  // Something serious that turns up on the way is checked like any other correction.
  await post("grillings", { page: "login" });
  await round();
  await round({ minor: ["A missing row"] });
  await round({ found: ["The row was missing for a reason"] });
  expect(await round()).toContain("with fresh eyes");
  expect(await state()).toMatchObject({ status: "clear" });
});

test("the limit does not end a grilling on a correction", async () => {
  const { post, round, state } = await setup("executable-plan");
  const upToLimit = async () => {
    await post("grillings", { page: "login", maxRounds: 3 });
    await round({ found: ["One"] });
    await round({ found: ["Two"] });
    await round({ found: ["Two, corrected"] });
  };
  await upToLimit();
  const check = await round();
  expect(check).toContain("Check the last corrections");
  expect(check).toContain("- Two\n- Two, corrected");
  expect(check).not.toContain("- One");
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ status: "clear" });

  // It happens once, so a grilling always ends.
  await upToLimit();
  await round({ found: ["Three"] });
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ status: "stopped", reason: "limit" });

  await upToLimit();
  await round({ minor: ["Small"] });
  await round({ found: ["Four"] });
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ status: "stopped", reason: "limit" });
});

test("a single round has no check, also at the limit", async () => {
  const { post, round, state } = await setup();
  await post("grillings", { page: "login", repeat: false, maxRounds: 1 });
  await round({ found: ["One"] });
  expect(await round()).toBeNull();
  expect(await state()).toMatchObject({ reason: "one-round" });

  // Nothing was corrected, so the check is about the whole page.
  await post("grillings", { page: "login", maxRounds: 1 });
  await round();
  expect(await round()).toContain("Find contradictions");
  expect(await state()).toMatchObject({ status: "clear" });
});

test("you choose an agent for the rounds and one for the check", async () => {
  const { useCases, post, round } = await setup();
  await post("grillings", { page: "login", agent: "a", freshAgent: "b" });
  const chosen = async () =>
    (await useCases.readSnapshot.getSnapshot()).signals.at(-1)?.tasks[0]
      ?.chosenAgent;
  expect(await chosen()).toBe("a");
  expect(await round()).toBeNull();
  for (const id of ["a", "b"]) {
    const { signals } = await useCases.readSnapshot.getSnapshot();
    const signal = signals.at(-1);
    const task = signal?.tasks?.[0]?.id ?? "";
    expect(await chosen()).toBe(id);
    await useCases.sendSignal.chooseTaskAgent(signal?.id ?? "", task, "");
    await round();
  }
});

test("a grilled plan only counts as changed if its text changes", async () => {
  const { useCases, post, round, isDrifted } = await setup("executable-plan");
  const plan = (step: object) =>
    useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [{ id: "a", title: "Build it", ...step }],
    });
  await plan({});
  await post("grillings", { page: "login" });
  expect(await round()).toContain("This is a plan.");
  await round();

  await plan({ status: "done", note: "Built" });
  expect(await isDrifted()).toBe(false);
  await plan({ id: "b", description: "Something else" });
  expect(await isDrifted()).toBe(true);
});

test("only the grilling itself settles a drifted grilling, not Reconcile", async () => {
  const { app, useCases, post, edit, round, isDrifted } = await setup();
  await useCases.savePage.upsertPage({
    ...{ slug: "other", phase: "plan", pageType: "note", dependsOn: ["login"] },
    ...{ title: "Other", summary: "", body: "Uses the login" },
  });
  await post("grillings", { page: "login" });
  await round();
  const driftedIds = async () =>
    (await useCases.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id);
  const grilling = "record:grillings:grill-login";
  const reconcile = async (ids?: string[]) =>
    app.request("/api/initiatives/a/reconcile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });

  await edit("New text");
  expect(await driftedIds()).toContain("page:other");
  expect(await isDrifted()).toBe(true);
  // The browser offers this in the Reconcile dialog, and counts it.
  const offered = driftToReconcile(
    (await useCases.readSnapshot.getSnapshot()).drift,
  );
  expect(offered.map((n) => n.id)).toEqual(["page:other"]);

  // `atelier reconcile` calls this, with or without ids.
  await expect(
    useCases.reconcile.markArtifactsReconciled(["page:other", grilling]),
  ).rejects.toThrow(`leaves out "${grilling}". Only the next round`);
  expect((await reconcile([grilling])).ok).toBe(false);
  expect(await driftedIds()).toContain("page:other");
  await useCases.reconcile.markArtifactsReconciled();
  expect(await driftedIds()).toEqual([grilling]);
  expect((await reconcile()).ok).toBe(true);
  expect(await isDrifted()).toBe(true);
  await edit("Newer text");
  expect((await reconcile(["page:other"])).ok).toBe(true);
  expect(await driftedIds()).toEqual([grilling]);

  // A saved round settles it, and so does a new grilling.
  await round();
  expect(await isDrifted()).toBe(false);
  await edit("Text after the grilling");
  expect(await isDrifted()).toBe(true);
  await post("grillings", { page: "login" });
  expect(await isDrifted()).toBe(false);
});

/** A grilled plan, with a way to change its steps like an agent or the user would. */
async function planSetup() {
  const base = await setup("executable-plan");
  const step = (id: string, more: object = {}) => ({
    id,
    title: `Step ${id}`,
    description: `About ${id}`,
    ...more,
  });
  const plan = (
    steps: readonly (string | ReturnType<typeof step>)[],
    more: object = {},
  ) =>
    base.useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: steps.map((s) => (typeof s === "string" ? step(s) : s)),
      ...more,
    });
  const changes = async () => changesOf(await base.state());
  return { ...base, step, plan, changes };
}

const nothing = {
  changed: [],
  added: [],
  removed: [],
  moved: [],
  plan: false,
  text: false,
};

test("a grilling finds the steps that its rounds changed, added, removed, and renamed", async () => {
  const { post, round, step, plan, changes, state, useCases } =
    await planSetup();
  await plan(["a", "b", "c", "d"]);
  await post("grillings", { page: "login" });
  await plan([
    step("a", { description: "Better" }),
    step("b", { title: "Renamed" }),
    "d",
    "e",
  ]);
  await round({ found: ["A gap"] });
  expect(await changes()).toEqual({
    ...nothing,
    changed: ["a", "b"],
    added: ["e"],
    removed: [{ id: "c", title: "Step c" }],
  });
  // No old text, and no old title of a step that is still there.
  const saved = JSON.stringify(await state());
  expect(saved).not.toContain("About");
  expect(saved).not.toContain("Step b");

  // The next round takes some of it back.
  await plan(["a", step("b", { title: "Renamed" }), "d"]);
  await round();
  await round();
  expect(await changes()).toEqual({
    ...nothing,
    changed: ["b"],
    removed: [{ id: "c", title: "Step c" }],
  });
  expect((await inboxOf(useCases))[0]?.summary).toEndWith(
    " 2 steps changed during the grilling.",
  );
  const { issues } = (await useCases.readSnapshot.getSnapshot()).validation;
  expect(issues.filter((i) => i.severity === "error")).toEqual([]);
});

test("a grilling ignores what execution writes, and sees checks and the text of a plan", async () => {
  const { post, round, step, plan, changes, edit, useCases } =
    await planSetup();
  await plan(["a"]);
  await post("grillings", { page: "login" });
  await plan([step("a", { status: "done", note: "Built" })], {
    checks: [{ id: "tests", command: "bun test" }],
  });
  await round({ found: ["A missing check"] });
  expect(await changes()).toEqual({ ...nothing, plan: true });

  await edit("Better text");
  await round();
  expect(await changes()).toEqual({ ...nothing, plan: true, text: true });
  await round();
  expect((await inboxOf(useCases))[0]?.summary).toEndWith(
    " No steps changed during the grilling.",
  );
});

test("changes of the user while a question was open do not count", async () => {
  const { useCases, post, round, step, plan, changes, edit } =
    await planSetup();
  await plan(["a", "b", "c"]);
  await post("grillings", { page: "login" });
  await round({ questions: [question("q1")] });
  await plan(["c", step("a", { description: "Mine" }), "b"]);
  await edit("My text");
  await post("questions/q1/answer", { freeText: "A" });
  // The answer sent the round. Asking for it again keeps the state of the first time.
  await plan([
    "c",
    step("a", { description: "Mine" }),
    step("b", { role: "x" }),
  ]);
  await useCases.runOperation.runOperation("continue-grilling", {
    page: "login",
  });
  await round();
  expect(await changes()).toEqual({ ...nothing, changed: ["b"] });
});

test("a moved step counts, an inserted one does not move others, and a move back cancels", async () => {
  const { post, round, plan, changes } = await planSetup();
  await plan(["a", "b", "c", "d"]);
  await post("grillings", { page: "login" });
  await plan(["x", "a", "b", "c", "d"]);
  await round({ found: ["A step was missing"] });
  expect(await changes()).toEqual({ ...nothing, added: ["x"] });

  await plan(["x", "a", "c", "b", "d"]);
  await round({ found: ["Wrong order"] });
  expect(await changes()).toEqual({
    ...nothing,
    added: ["x"],
    moved: ["b", "c"],
  });

  await plan(["x", "a", "b", "c", "d"]);
  await round();
  expect(await changes()).toEqual({ ...nothing, added: ["x"] });
});

test("a round that is sent again after a failure starts from its first state", async () => {
  const { useCases, post, round, plan, step, changes } = await planSetup();
  await plan(["a"]);
  await post("grillings", { page: "login" });
  const claimed = await useCases.claimTasks.claimNext();
  const taskIds = claimed?.tasks.map((t) => t.id) ?? [];
  await plan([step("a", { title: "Half done" })]);
  await useCases.finishTasks.finish({
    taskIds,
    claimId: claimed?.claimId ?? "",
    result: "failed",
    summary: "Crashed",
  });
  const signal = (await useCases.readSnapshot.getSnapshot()).signals.at(-1);
  await useCases.sendSignal.sendAgain(signal?.id ?? "", taskIds);
  await round();
  expect(await changes()).toEqual({ ...nothing, changed: ["a"] });
});

test("sections are told apart by their headings, also two with the same one", async () => {
  const { post, round, edit, state, useCases } = await setup();
  const page = (intro: string, first: string, second: string) =>
    edit(
      `${intro}\n\n## Example\n\n${first}\n\n\`\`\`\n# no heading\n\`\`\`\n\n## Example\n\n${second}`,
    );
  await page("Intro", "One", "Two");
  await post("grillings", { page: "login" });
  await page("New intro", "One", "Rewritten");
  await round({ found: ["A gap"] });
  expect(changesOf(await state())).toEqual({
    ...nothing,
    changed: ["", "Example\n2"],
  });
  expect(JSON.stringify(await state())).not.toContain("Rewritten");
  await round();
  expect((await inboxOf(useCases))[0]?.summary).toEndWith(
    " 2 sections changed during the grilling.",
  );

  await edit("No headings");
  await post("grillings", { page: "login" });
  await edit("Still no headings");
  await round({ found: ["A gap"] });
  expect(changesOf(await state())).toEqual({ ...nothing, changed: [""] });
});

test("a grilling from before the comparison stays valid and says no number", async () => {
  const { post, round, state, useCases } = await setup();
  await post("grillings", { page: "login" });
  const { start: _start, ...older } = await state();
  await useCases.saveRecord.upsertRecord(
    "grillings",
    older as unknown as Record<string, unknown>,
    older.id,
  );
  await round();
  await round();
  expect(changesOf(await state())).toBeUndefined();
  expect((await inboxOf(useCases))[0]?.summary).toBe(
    'The grilling of "Login" passed after 2 rounds with no open points.',
  );
});

/** The inbox, newest first, as the browser gets it. */
const inboxOf = async (useCases: UseCases) =>
  (await useCases.readSnapshot.getSnapshot()).inbox;

test("the inbox says what a round needs, and nothing if the next one starts", async () => {
  const { useCases, post, round } = await setup();
  const newest = async () => {
    const [entry] = await inboxOf(useCases);
    if (!entry) throw new Error("The inbox is empty");
    return { ...entry, shownKind: inboxKindOf(entry) };
  };
  const waiting = async () =>
    pagesWithOpenQuestions((await useCases.readSnapshot.getSnapshot()).records);
  const answer = (id: string) =>
    post(`questions/${id}/answer`, { freeText: "A" });
  await post("grillings", { page: "login" });

  await round({ questions: [question("q1")] });
  expect(await newest()).toMatchObject({
    shownKind: "waiting",
    summary: 'The grilling of "Login" asked you 1 question.',
    awaits: [{ collection: "questions", id: "q1" }],
    link: { page: "login" },
  });
  expect(await waiting()).toEqual(["login"]);
  await answer("q1");
  expect((await newest()).shownKind).toBeUndefined();
  expect((await newest()).awaits).toEqual([]);
  expect(await waiting()).toEqual([]);

  await round({ questions: [question("q2"), question("q3")] });
  await answer("q2");
  expect(await newest()).toMatchObject({
    shownKind: "waiting",
    awaits: [{ collection: "questions", id: "q3" }],
  });
  expect(await waiting()).toEqual(["login"]);
  await answer("q3");
  expect((await newest()).shownKind).toBeUndefined();

  const before = (await inboxOf(useCases)).length;
  await round({ found: ["A gap, corrected"] });
  expect(await inboxOf(useCases)).toHaveLength(before);
  await round();
  expect(await newest()).toMatchObject({
    summary:
      'The grilling of "Login" passed after 4 rounds with no open points. No sections changed during the grilling.',
    link: { page: "login" },
  });
  expect((await newest()).shownKind).toBeUndefined();
});

test("the inbox says that a grilling stopped, and failed rounds look as before", async () => {
  const { useCases, post, round } = await setup();
  const newest = async () => (await inboxOf(useCases))[0];
  await post("grillings", { page: "login", maxRounds: 2 });
  await round({ found: ["One"] });
  await round({ found: ["Two", "Three"] });
  expect(await newest()).toMatchObject({
    kind: "stopped",
    summary:
      'The grilling of "Login" stopped after 2 rounds with 2 points open.',
    link: { page: "login", anchor: "grilling-points-login" },
  });

  await post("grillings", { page: "login", repeat: false });
  await round({ questions: [question("q1")] });
  const asking = await newest();
  expect(asking && inboxKindOf(asking)).toBe("waiting");
  await post("questions/q1/answer", { freeText: "A" });
  const answered = await newest();
  expect(answered && inboxKindOf(answered)).toBe("stopped");
  // The answer is work of its own now.
  await round({}, false);

  await post("grillings", { page: "login" });
  await round({}, false);
  expect(await newest()).toMatchObject({
    kind: "stopped",
    summary:
      'The grilling of "Login" stopped after 0 rounds with no open points, because an agent did not finish its round.',
  });

  await post("grillings", { page: "login" });
  const claimed = await useCases.claimTasks.claimNext();
  await useCases.finishTasks.finish({
    taskIds: claimed?.tasks.map((t) => t.id) ?? [],
    claimId: claimed?.claimId ?? "",
    result: "failed",
    summary: "The model was not there",
  });
  expect(await newest()).toMatchObject({
    kind: "failed",
    summary: "The model was not there",
  });
  expect(await newest()).not.toHaveProperty("link");
});

test("the sidebar marks a page with an open question, also in a folded group", async () => {
  const { useCases, post, round } = await setup();
  registerPlaybookClient(
    { id: PLAYBOOK_ID, playbookId: PLAYBOOK_ID },
    HYPERAGENTIC_CLIENT,
  );
  await post("grillings", { page: "login" });
  await round({ questions: [question("q1")] });
  for (const { id } of await inboxOf(useCases)) {
    await useCases.manageInbox.delete(id);
  }

  /** Draws the sidebar with what the browser saved about it. */
  const outline = async (saved: Record<string, unknown>) => {
    const before = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => {
            const found = Object.entries(saved).find(([k]) =>
              key.includes(`:${k}`),
            );
            return found ? JSON.stringify(found[1]) : null;
          },
        },
      },
    });
    try {
      return renderToStaticMarkup(
        createElement(PhaseOutline, {
          snapshot: await useCases.readSnapshot.getSnapshot(),
          activePhase: "plan",
          activeView: { kind: "initiative-home" },
        } as unknown as PhaseOutlineProps),
      );
    } finally {
      if (before) Object.defineProperty(globalThis, "window", before);
      else Reflect.deleteProperty(globalThis, "window");
    }
  };
  const own = 'aria-label="Waits for your answer"';
  const inside = 'aria-label="A page in here waits for your answer"';
  const byPhase = { "outline-grouped": false, "outline-collapsed": [] };
  const byProblem = { "outline-grouped": true, "outline-collapsed": [] };
  for (const unfolded of [byPhase, byProblem]) {
    const html = await outline(unfolded);
    expect(html).toContain(own);
    expect(html).not.toContain(inside);
  }
  for (const folded of [
    { ...byPhase, "outline-collapsed": ["phase-plan"] },
    { ...byProblem, "outline-collapsed": ["group-"] },
  ]) {
    const html = await outline(folded);
    expect(html).toContain(inside);
    expect(html).not.toContain(own);
  }

  await post("questions/q1/answer", { freeText: "A" });
  expect(await outline(byPhase)).not.toContain("your answer");
});

test("the grilling box renders all four states, tracks reordered steps, hides buttons in static mode, and clears marks on execute", async () => {
  const { useCases, post, round } = await setup("executable-plan");
  const step = (id: string, title: string): PlanStep => ({
    id,
    title,
    description: title,
    role: "implementer",
    status: "pending",
    acceptance: ["Done"],
    dependsOn: [],
  });
  const saveSteps = async (steps: readonly PlanStep[]) => {
    await useCases.saveRecord.upsertRecord(
      "plan",
      {
        title: "Login plan",
        intent: "Ship login",
        steps,
        invariants: [],
        constraints: [],
        verifications: [],
      },
      "default",
    );
  };
  await saveSteps([
    step("s1", "First"),
    step("s2", "Second"),
    step("s3", "Third"),
  ]);

  const renderBox = async (
    targetService: UseCases = useCases,
    readOnly = false,
  ) => {
    const snapshot = await targetService.readSnapshot.getSnapshot();
    const page = snapshot.pages.find((p) => p.slug === "login");
    expect(page).toBeDefined();
    if (!page) throw new Error("missing login page");
    const prev = (globalThis as Record<string, unknown>).__ATELIER_STATIC__;
    if (readOnly)
      (globalThis as Record<string, unknown>).__ATELIER_STATIC__ = {
        readOnly: true,
      };
    try {
      return renderToStaticMarkup(
        createElement(GrillingStatus, {
          page,
          snapshot: snapshot as never,
          onReload: () => {},
          onOpenView: () => {},
        }),
      );
    } finally {
      if (prev === undefined) {
        delete (globalThis as Record<string, unknown>).__ATELIER_STATIC__;
      } else {
        (globalThis as Record<string, unknown>).__ATELIER_STATIC__ = prev;
      }
    }
  };

  // Never grilled keeps small line
  expect(await renderBox()).toContain("Not grilled yet.");

  // Running state
  await post("grillings", { page: "login", maxRounds: 3 });
  const runningHtml = await renderBox();
  expect(runningHtml).toContain('data-state="running"');
  expect(runningHtml).toContain("Being grilled");
  expect(runningHtml).toContain("Stop");

  // Waiting state with reordered steps (s2 moved before s1, s3 edited)
  await saveSteps([
    step("s2", "Second"),
    step("s1", "First"),
    step("s3", "Third updated"),
  ]);
  await round({
    found: ["Step order was wrong."],
    questions: [question("q1")],
  });
  const waitingHtml = await renderBox();
  expect(waitingHtml).toContain('data-state="waiting"');
  expect(waitingHtml).toContain("Waiting for your answer");
  expect(waitingHtml).toContain("Stop");
  expect(waitingHtml).toContain("#plan-step-s3");
  expect(waitingHtml).toContain("new order of");

  // Passed state (interview finds nothing, then fresh-eyes check finds nothing)
  await post("questions/q1/answer", { freeText: "Yes" });
  await round({});
  await round({});
  const passedHtml = await renderBox();
  expect(passedHtml).toContain('data-state="passed"');
  expect(passedHtml).toContain("Passed");
  expect(passedHtml).toContain("Go to Execute");
  expect(passedHtml).toContain("Grill again");

  // Static read-only export hides buttons
  const staticHtml = await renderBox(useCases, true);
  expect(staticHtml).toContain("Passed");
  expect(staticHtml).not.toContain("Go to Execute");
  expect(staticHtml).not.toContain("Grill again");
  expect(staticHtml).not.toContain("<button");

  // Executing the plan clears the grilling marks
  const beforeExec = await useCases.readSnapshot.getSnapshot();
  const grillingBefore = beforeExec.records.grillings?.find(
    (r) => r.id === "grill-login",
  )?.data as unknown as Grilling;
  expect(grillingBefore.executedAt).toBeUndefined();
  expect(markedByGrilling(grillingBefore).has("s3")).toBe(true);
  expect(await post("plan/execute", {})).toBe(201);
  const afterExec = await useCases.readSnapshot.getSnapshot();
  const grillingAfter = afterExec.records.grillings?.find(
    (r) => r.id === "grill-login",
  )?.data as unknown as Grilling;
  expect(grillingAfter.executedAt).toEqual(expect.any(String));
  expect(markedByGrilling(grillingAfter).size).toBe(0);

  // Stopped state on a non-plan page marks changed sections
  const note = await setup("note");
  await note.edit("Intro\n\n## Details\n\nOld text.");
  await note.post("grillings", { page: "login", repeat: false });
  await note.edit("Intro\n\n## Details\n\nNew text with example.");
  await note.round({ found: ["Details lacked an example."] });
  const stoppedHtml = await renderBox(note.useCases);
  expect(stoppedHtml).toContain('data-state="stopped"');
  expect(stoppedHtml).toContain("Stopped");
  const snap = await note.useCases.readSnapshot.getSnapshot();
  const page = snap.pages.find((p) => p.slug === "login");
  if (!page) throw new Error("missing login page");
  const marks = grillingSectionMarks(page, snap as never);
  expect(Object.values(marks)).toContain(GRILLING_MARK);
});

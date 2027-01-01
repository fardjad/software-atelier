/** Agents and the user change the same pages and decisions. */
import { afterEach, describe, expect, test } from "bun:test";
import { cleanUpAgents, FAST, setUpAgents } from "./support/agent-harness.ts";
import { moveTime } from "./support/clock.ts";
import { until } from "./support/turns.ts";

afterEach(cleanUpAgents);

interface Result {
  readonly conflicts: readonly { on: string; reason: string }[];
  readonly data?: Readonly<Record<string, unknown>>;
}
type Read = readonly { readonly revision: string; readonly body?: string }[];

async function start() {
  const web = await setUpAgents();
  const { user, initiativeId } = web;
  const page = (slug: string, body: string, dependsOn: string[] = []) =>
    user.savePage.upsertPage({
      slug,
      phase: "discover",
      pageType: "note",
      title: slug,
      summary: "",
      body,
      dependsOn,
    });
  const decide = (verdict: string, status = "accepted") =>
    user.saveRecord.upsertRecord(
      "decisions",
      {
        title: "Expiry",
        verdict,
        status,
        ...(status === "accepted"
          ? { approval: { kind: "quote", quote: verdict } }
          : {}),
      },
      "dec-a",
    );
  const body = async (slug: string) =>
    (await user.readContent.getPage(slug))?.body;
  const accept = async (apply = true) => {
    const revision = (await user.readContent.getRecord("decisions", "dec-a"))
      ?.revision;
    const res = await web.fetch(
      `${web.url()}/api/initiatives/${initiativeId}/playbooks/hyperagentic/decisions/dec-a/accept`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision, apply }),
      },
    );
    expect(res.status).toBe(200);
  };
  const signals = async () =>
    (await user.readSnapshot.getSnapshot()).signals.filter(
      (s) => s.tasks[0]?.action === "apply-decision",
    );
  const holdups = async () =>
    Object.values((await user.readSnapshot.getSnapshot()).taskHoldups ?? {});
  await page("goals", "The price is 10.");
  return { ...web, page, decide, body, accept, signals, holdups };
}

type Instance = Awaited<
  ReturnType<
    ReturnType<Awaited<ReturnType<typeof start>>["connect"]>["instance"]
  >
>;

/** What a script of the agent gets. */
const tool = async <T>(instance: Instance, name: string, input: object) =>
  ((await instance.call("tool", { name, input })) as { data: T }).data;
const read = async (instance: Instance, slug: string) =>
  (
    await tool<Read>(instance, "atelier_read", { ids: [`page:${slug}`] })
  )[0] as Read[number];
const save = (instance: Instance, slug: string, fields: object) =>
  tool<Result>(instance, "atelier_apply_change_set", {
    pages: [{ slug, ...fields }],
  });
const TO_20 = {
  patches: [{ find: "price is 10", replace: "price is 20" }],
};

describe("two requests about one page", () => {
  test("the second one waits, and learns what the first one changed and why", async () => {
    const web = await start();
    const { instance } = web.connect();
    const first = await web.comment("Make the price 20");
    const editor = await instance();
    await until("first task", () => editor.taskIds()[0]);
    const second = await web.comment("Make the price 5");
    await until("reason", async () =>
      (await web.holdups()).some((r) => r.includes("same page")),
    );
    const { revision } = await read(editor, "goals");
    await save(editor, "goals", { revision, body: "The price is 20." });
    await editor.finish("done", "Raised the price to 20");
    editor.settle();
    await until("second task", () =>
      editor.taskIds().includes(`${second.signal.id}.1`),
    );
    expect(editor.prompt()).toContain(
      '- "Make the price 20" Done: Raised the price to 20 It changed page:goals.',
    );
    expect(editor.prompt()).toContain("ask the user which one counts");
    expect((await web.taskOf(first))?.changed).toEqual(["page:goals"]);
    await editor.finish("done", "Asked");
    editor.settle();
    // What was finished before the user wrote is part of what they saw.
    moveTime(1);
    const third = await web.comment("Add a unit");
    await until("third task", () =>
      editor.taskIds().includes(`${third.signal.id}.1`),
    );
    expect(editor.prompt()).not.toContain("Others worked on");
  });

  test("a page that a task changed along the way is taken as well", async () => {
    const web = await start();
    await web.page("roles", "Everybody.");
    const { instance } = web.connect();
    await web.comment("Name the roles too");
    const editor = await instance();
    await until("task", () => editor.taskIds()[0]);
    const { revision } = await read(editor, "roles");
    await save(editor, "roles", { revision, body: "Admins." });
    await web.comment("Shorten", "roles");
    await until("reason", async () =>
      (await web.holdups()).some((r) => r.includes("Name the roles too")),
    );
  });

  test("an outdated save changes nothing, and both changes are kept after reading again", async () => {
    const web = await start();
    await web.page("goals", "The price is 10.\n\nIt is monthly.");
    const { instance } = web.connect();
    await web.comment("Make the price 20");
    const editor = await instance();
    await until("task", () => editor.taskIds()[0]);
    const { revision } = await read(editor, "goals");
    // Somebody else was faster.
    await web.page("goals", "The price is 10.\n\nIt is yearly.");
    const late = await save(editor, "goals", {
      revision,
      ...TO_20,
    });
    expect(late.conflicts[0]?.on).toBe("page:goals");
    expect(await web.body("goals")).toContain("price is 10");
    // Without a revision, it could overwrite what it never read.
    const blind = await save(editor, "goals", { body: "Mine" });
    expect(blind.conflicts[0]?.reason).toContain("revision");
    const again = await read(editor, "goals");
    await save(editor, "goals", {
      revision: again.revision,
      ...TO_20,
    });
    expect((await web.body("goals"))?.trim()).toBe(
      "The price is 20.\n\nIt is yearly.",
    );
  });

  test("an agent without a task, or with a withdrawn one, saves nothing", async () => {
    const web = await start();
    const { instance } = web.connect({
      ...FAST,
      tickMs: 60_000,
      renewMs: 60_000,
      claimForMs: 90_000,
    });
    const sent = await web.comment("Make the price 20");
    const editor = await instance();
    await until("task", () => editor.taskIds()[0]);
    const { revision } = await read(editor, "goals");
    await web.user.comments.updateComment(sent.id, { status: "resolved" });
    await expect(
      save(editor, "goals", { revision, body: "The price is 20." }),
    ).rejects.toThrow("no longer have this task. The comment was resolved.");
    expect(await web.body("goals")).toContain("10");
  });
});

test("what an agent finds has the id that it needs to read it", async () => {
  const web = await start();
  await web.page("goals", "The price is 10.");
  await web.decide("The price is 10", "proposed");
  const { instance } = web.connect();
  await web.comment("Look for the price");
  const editor = await instance();
  const found = await tool<{ id: string }[]>(editor, "atelier_search", {
    query: "price",
  });
  const ids = found.flatMap(({ id }) => id ?? []);
  expect(ids).toContain("page:goals");
  expect(ids).toContain("record:decisions:dec-a");
  expect(await tool<Read>(editor, "atelier_read", { ids })).toHaveLength(
    ids.length,
  );
});

describe("a decision that changes", () => {
  const incorporate = async (
    web: Awaited<ReturnType<typeof start>>,
    instance: Instance,
    slug: string,
    body: string,
  ) =>
    tool<Result>(instance, "hyperagentic_incorporate_decision", {
      decision: "dec-a",
      revision: (await web.user.readContent.getRecord("decisions", "dec-a"))
        ?.revision,
      pages: [{ slug, revision: (await read(instance, slug)).revision, body }],
    });

  test("stops the task between two saves, and the requested task corrects every page", async () => {
    const web = await start();
    const slugs = ["one", "two", "three"];
    for (const slug of slugs) await web.page(slug, "Unknown", ["dec-a"]);
    await web.decide("15 minutes", "proposed");
    const { instance, instances } = web.connect();
    await web.accept();
    const editor = await instance();
    editor.obedient = false;
    await until("task", () => editor.taskIds()[0]);
    const [old] = editor.taskIds();
    await incorporate(web, editor, "one", "15 minutes");
    // Another agent records what the user said next.
    moveTime(1);
    await web.decide("5 minutes");
    await expect(incorporate(web, editor, "two", "15 minutes")).rejects.toThrow(
      "The decision changed",
    );
    expect(await web.body("two")).toContain("Unknown");
    // Saving a decision sends nothing by itself.
    expect((await web.signals()).map((s) => s.tasks[0]?.status)).toEqual([
      "closed",
    ]);
    await web.user.runOperation.runOperation("request-decision-task", {
      decision: "dec-a",
    });
    // The new task waits until the old one has really stopped.
    await until("interrupt", () => editor.has("interrupt") || editor.stopped);
    editor.settle();
    const next = await until("new task", () =>
      instances.findLast((i) => i.taskIds()[0] && i.taskIds()[0] !== old),
    );
    expect(next.prompt()).toContain("Not finished: The decision changed");
    expect(next.prompt()).toContain("It changed page:one.");
    for (const slug of slugs) await incorporate(web, next, slug, "5 minutes");
    await next.finish("done", "Applied");
    for (const slug of slugs) {
      expect((await web.body(slug))?.trim()).toBe("5 minutes");
    }
    const { drift } = await web.user.readSnapshot.getSnapshot();
    const drifted = drift.nodes.filter((n) => n.driftReasons.length > 0);
    expect(drifted.map((n) => n.id)).toEqual([]);
  });

  test("sends one task if the user changes it and applies it with the button", async () => {
    const web = await start();
    await web.decide("15 minutes", "proposed");
    await web.accept();
    await web.accept();
    expect(await web.signals()).toHaveLength(1);
    // Nobody applies a verdict that the user has not accepted yet.
    await web.decide("5 minutes", "proposed");
    expect((await web.signals())[0]?.tasks?.[0]?.status).toBe("closed");
    expect(await web.signals()).toHaveLength(1);
    await web.accept();
    expect((await web.signals()).map((s) => s.tasks[0]?.status)).toEqual([
      "closed",
      "ready",
    ]);
    // Other words around the same verdict change nothing for the pages.
    const { data } =
      (await web.user.readContent.getRecord("decisions", "dec-a")) ?? {};
    await web.user.saveRecord.upsertRecord(
      "decisions",
      { ...data, rationale: "Shorter is safer" },
      "dec-a",
    );
    expect(await web.signals()).toHaveLength(2);
  });

  test("an agent that recorded it requests the task, which starts afterwards", async () => {
    const web = await start();
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.architect"],
      () => ({
        model: "a/model",
      }),
    );
    const { instances } = web.connect();
    const sent = await web.comment(
      "Use 15 minutes",
      "goals",
      "hyperagentic.architect",
    );
    const architect = await until("hyperagentic.architect", () =>
      instances.find((i) => i.taskIds()[0]),
    );
    const request = () =>
      tool<Result>(architect, "hyperagentic_request_decision_task", {
        decision: "dec-a",
      });
    expect((await request()).conflicts[0]?.reason).toContain("not exist");
    await tool(architect, "atelier_apply_change_set", {
      records: [
        {
          collection: "decisions",
          id: "dec-a",
          data: {
            title: "Expiry",
            verdict: "15 minutes",
            status: "accepted",
            approval: { kind: "comment", id: sent.id },
          },
        },
      ],
    });
    expect((await request()).data).toMatchObject({ sent: true });
    expect((await request()).data).toMatchObject({ sent: false });
    await until("reason", async () =>
      (await web.holdups()).some((r) => r.includes("same page or record")),
    );
    await architect.finish("done", "Recorded it");
    architect.settle();
    const editor = await until("hyperagentic.editor", () =>
      instances.find((i) => i !== architect && i.taskIds()[0]),
    );
    expect(editor.prompt()).toContain("incorporate-decision");
    expect(editor.prompt()).toContain("Recorded it");
  });
});

import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlaybookRegistry } from "../src/application/extending/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { testProgram } from "./support/allowed-extensions.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import { openAsSam } from "./support/signed-in.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const dirs: string[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function workspace(extensions: Readonly<Record<string, string>> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "atelier-operations-"));
  dirs.push(dir);
  for (const [name, code] of Object.entries(extensions)) {
    await mkdir(join(dir, "extensions", name), { recursive: true });
    await Bun.write(join(dir, "extensions", name, "server.js"), code);
  }
  return dir;
}

const DECISION = {
  title: "Expiry",
  verdict: "Expires after 15 minutes.",
  status: "accepted",
};

/** Two decisions, and a page for each entry that depends on what the entry lists. */
async function open(pages: Readonly<Record<string, readonly string[]>>) {
  const dir = await workspace();
  const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
  const useCases = createTestUseCases(repo, new InMemoryEventBus());
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const decide = (id: string, data: object = {}) =>
    useCases.saveRecord.upsertRecord(
      "decisions",
      {
        ...DECISION,
        // Every change gets its own approval.
        approval: { kind: "quote", quote: JSON.stringify(data) },
        ...data,
      },
      id,
    );
  await decide("dec-a");
  await decide("dec-b");
  const savePage = (slug: string, dependsOn: readonly string[], body = "15") =>
    useCases.savePage.upsertPage({
      slug,
      phase: "discuss",
      pageType: "note",
      title: slug,
      summary: "",
      body,
      dependsOn,
    });
  for (const [slug, dependsOn] of Object.entries(pages)) {
    await savePage(slug, dependsOn);
  }
  await useCases.reconcile.markArtifactsReconciled();
  /** What each of these pages is drifted for. */
  const drifted = async (...slugs: readonly string[]) => {
    const { drift } = await useCases.readSnapshot.getSnapshot();
    return Object.fromEntries(
      (slugs.length > 0 ? slugs : Object.keys(pages)).map((slug) => [
        slug,
        drift.nodes
          .find((n) => n.id === `page:${slug}`)
          ?.driftReasons.map((r) => r.upstreamId)
          .sort(),
      ]),
    );
  };
  return { dir, repo, useCases, decide, savePage, drifted };
}

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const proc = Bun.spawn(
    [process.execPath, ...testProgram(...args, "--workspace", dir)],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

const COUNT = `
export const operations = [{
  name: "count-pages",
  description: "Counts the pages.",
  input: { type: "object", properties: { atLeast: { type: "number" } } },
  output: { type: "object", properties: { count: { type: "number" } } },
  run: async ({ atLeast = 0 }, ctx) => {
    const count = (await ctx.read()).pages.length;
    return {
      checked: ["The number of pages"],
      conflicts: count < atLeast ? [{ on: "pages", reason: "Not enough pages" }] : [],
      data: { count },
    };
  },
}];
`;

test("the CLI runs an operation of an extension, and the agent instructions list it", async () => {
  const dir = await workspace({
    count: COUNT,
    broken: "export const operations = ;",
    // A second operation with the same name does not replace the first one.
    second: COUNT.replace("Counts the pages.", "Something else."),
  });
  await cli(dir, "init", "--title", "Payments");
  const listed = await cli(dir, "count", "--help");
  expect(listed.stderr).toContain('extension "broken" was not loaded');
  expect(listed.stderr).toContain('already an operation named "count-pages"');
  expect(listed.stdout).toContain("  count-pages  Counts the pages.");
  const [described, passed, conflict, notAnObject, unknown, skill, plainSkill] =
    await Promise.all([
      cli(dir, "count", "count-pages", "--help"),
      cli(dir, "count", "count-pages", "--json", "{}"),
      cli(dir, "count", "count-pages", "--json", '{"atLeast":99}'),
      cli(dir, "count", "count-pages", "--json", "[]"),
      cli(dir, "operation", "run", "nope", "--json", "{}"),
      cli(dir, "--skill"),
      cli(await workspace(), "--skill"),
    ]);
  expect(JSON.parse(described.stdout).output.properties.count.type).toBe(
    "number",
  );
  expect(JSON.parse(passed.stdout)).toMatchObject({ ok: true, conflicts: [] });
  expect(conflict.code).toBe(1);
  expect(JSON.parse(conflict.stdout)).toMatchObject({
    ok: false,
    conflicts: [{ on: "pages" }],
  });
  expect(notAnObject.stderr).toContain("must be a JSON object");
  expect(unknown.stderr).toContain("Core has: apply-change-set.");
  expect(skill.stdout).toContain("| `count-pages` | Counts the pages. |");
  expect(plainSkill.stdout).not.toContain("count-pages");
}, 20_000);

test("a Playbook offers its operations only to initiatives that use it", () => {
  const [builtin] = EMBEDDED_PLAYBOOK_BUNDLES;
  if (!builtin) throw new Error("No Playbook");
  const operation = (name: string) => ({
    name,
    description: "",
    input: {},
    output: {},
    run: async () => ({ checked: [], conflicts: [] }),
  });
  const bundle = (id: string, name: string, extendsPlaybookId?: string) => ({
    ...builtin,
    // The rules for its roles are there already.
    roles: {},
    manifest: {
      ...builtin.manifest,
      id,
      ...(extendsPlaybookId ? { extendsPlaybookId } : {}),
    },
    operations: [operation(name)],
  });
  const registry = new PlaybookRegistry([
    bundle("one", "op-one"),
    bundle("two", "op-two"),
    bundle("more", "op-more", "one"),
  ]);
  const names = (id: string) => registry.operations(id).map((op) => op.name);
  expect(names("one")).toEqual(expect.arrayContaining(["op-one", "op-more"]));
  expect(names("one")).not.toContain("op-two");
  expect(() => registry.register(bundle("three", "op-one"))).toThrow(
    "already an operation",
  );
  expect(() => registry.register(bundle("three", "Bad name"))).toThrow(
    "cannot be the name of an operation",
  );
  expect(() => registry.register(bundle("one", "op-one"))).toThrow(
    'already a Playbook or an extension "one"',
  );
  // A Playbook that is based on another one can keep its operations.
  const [shared] = registry.list();
  if (!shared) throw new Error("No Playbook");
  registry.register({
    ...shared,
    manifest: { ...shared.manifest, id: "copy" },
  });
  expect(names("copy").filter((name) => name === "op-one")).toHaveLength(1);
});

test("saving a page keeps it drifted, and reconciling clears it", async () => {
  const { useCases, decide, savePage, drifted } = await open({
    roles: ["dec-a"],
  });
  const expected = { roles: ["record:decisions:dec-a"] };
  expect(await drifted()).toEqual({ roles: [] });
  await decide("dec-a", { verdict: "Expires after 10 minutes." });
  expect(await drifted()).toEqual(expected);

  await useCases.savePage.patchPage("roles", [{ find: "15", replace: "10" }]);
  await savePage("roles", ["dec-a"], "Only a typo was fixed");
  // Adding another link does not accept the change either.
  await savePage("roles", ["dec-a", "dec-b"]);
  expect(await drifted()).toEqual(expected);

  await useCases.reconcile.markArtifactsReconciled(["page:roles"]);
  expect(await drifted()).toEqual({ roles: [] });
});

test("only a changed text marks what directly depends on it, until someone checks it", async () => {
  const { decide, savePage, drifted } = await open({ roles: ["dec-a"] });
  await decide("dec-new");
  await decide("dec-a", { dependsOn: ["dec-new"], reversalCost: "one-way" });
  await decide("dec-new", { verdict: "Changed further away." });
  expect(await drifted()).toEqual({ roles: [] });

  await decide("dec-a", { verdict: "Expires after 10 minutes." });
  const reasons = { roles: ["record:decisions:dec-a"] };
  expect(await drifted()).toEqual(reasons);
  await savePage("roles", ["dec-a"], "Edited");
  expect(await drifted()).toEqual(reasons);
});

test("a new page, or a link that an edit adds, does not start as drifted", async () => {
  const { decide, savePage, drifted } = await open({ roles: [] });
  await decide("dec-a", { verdict: "Changed before anything linked to it." });
  await savePage("roles", ["dec-a"]);
  await savePage("added", ["dec-a", "dec-b"]);
  expect(await drifted("roles", "added")).toEqual({ roles: [], added: [] });
});

/** Reads the revisions, so that a test can pass them on like an agent would. */
async function revisions(useCases: UseCases) {
  const { pages, records } = await useCases.readSnapshot.getSnapshot();
  return {
    page: (slug: string) => ({
      slug,
      revision: pages.find((p) => p.slug === slug)?.revision ?? "",
    }),
    decision: (id: string) => ({
      collection: "decisions",
      id,
      revision: records.decisions?.find((r) => r.id === id)?.revision ?? "",
    }),
  };
}

test("a change set saves everything, and keeps pages drifted", async () => {
  const { useCases, decide, drifted } = await open({
    roles: ["dec-a"],
    login: [],
  });
  await decide("dec-a", { verdict: "Expires after 10 minutes." });
  const { page, decision } = await revisions(useCases);
  const { conflicts, data } = await useCases.runOperation.runOperation(
    "apply-change-set",
    {
      pages: [
        { ...page("roles"), patches: [{ find: "15", replace: "10" }] },
        { ...page("login"), body: "New text", dependsOn: ["dec-a"] },
        {
          slug: "added",
          phase: "discuss",
          title: "Added",
          dependsOn: ["login"],
        },
      ],
      records: [{ ...decision("dec-b"), set: { title: "Renamed" } }],
    },
  );
  expect(conflicts).toEqual([]);
  expect(data).toMatchObject({ drifted: ["page:roles"], newIssues: [] });

  const after = await revisions(useCases);
  expect(data?.saved).toEqual([
    {
      id: "record:decisions:dec-b",
      revision: after.decision("dec-b").revision,
    },
    ...["roles", "login", "added"].map((slug) => ({
      id: `page:${slug}`,
      revision: after.page(slug).revision,
    })),
  ]);
  expect((await useCases.readContent.getPage("roles"))?.body).toBe("10");
  expect(
    (await useCases.readContent.getRecord("decisions", "dec-b"))?.data,
  ).toMatchObject({
    title: "Renamed",
    verdict: DECISION.verdict,
  });
  expect(await drifted("login", "added")).toEqual({ login: [], added: [] });
});

test("one bad edit in a change set changes nothing, and every problem is reported", async () => {
  const { dir, useCases, savePage } = await open({ roles: [], login: [] });
  const { page, decision } = await revisions(useCases);
  await savePage("login", [], "Changed by somebody else");
  const before = await useCases.readSnapshot.getSnapshot();
  const { conflicts, data } = await useCases.runOperation.runOperation(
    "apply-change-set",
    {
      pages: [
        { ...page("roles"), body: "Fine" },
        { ...page("login"), body: "Based on an old version" },
        { slug: "../escape", phase: "discuss", title: "X" },
        { slug: "no-title", phase: "discuss" },
      ],
      records: [
        { ...decision("dec-a"), set: { status: "nonsense" } },
        { collection: "decisions", id: "dec-b", set: { title: "No revision" } },
        { collection: "nope", id: "x", data: {} },
      ],
    },
  );
  expect(data).toBeUndefined();
  expect(conflicts.map((c) => c.on)).toEqual([
    "record:decisions:dec-a",
    "record:decisions:dec-b",
    "record:nope:x",
    "page:login",
    "page:../escape",
    "page:no-title",
  ]);
  expect(conflicts[3]?.currentRevision).toBe(
    before.pages.find((p) => p.slug === "login")?.revision,
  );
  const after = await useCases.readSnapshot.getSnapshot();
  expect(after.pages).toEqual(before.pages);
  expect(after.records).toEqual(before.records);

  const typo = await cli(
    dir,
    ...["operation", "run", "apply-change-set", "--json", '{"page":[]}'],
  );
  expect(typo.stderr).toContain("The input is not valid");
}, 20_000);

async function incorporate(
  useCases: UseCases,
  decision: string,
  input: object,
) {
  const { revision } = (await revisions(useCases)).decision(decision);
  return useCases.runOperation.runOperation("incorporate-decision", {
    decision,
    revision,
    ...input,
  });
}
const TEN = { verdict: "Expires after 10 minutes." };
const USE_TEN = { patches: [{ find: "15", replace: "10" }] };

test("incorporate-decision applies a decision to pages that depend on each other", async () => {
  const { useCases, decide, drifted } = await open({
    roles: ["dec-a"],
    login: ["roles"],
    invites: ["login", "dec-a"],
    other: ["dec-a"],
    checked: [],
  });
  await decide("dec-a", TEN);
  const { page } = await revisions(useCases);
  const { conflicts, data } = await incorporate(useCases, "dec-a", {
    pages: ["roles", "login", "invites"].map((slug) => ({
      ...page(slug),
      ...USE_TEN,
    })),
    unchanged: ["checked"],
  });
  expect(conflicts).toEqual([]);
  expect(data).toMatchObject({
    stillDrifted: [],
    notListed: ["other"],
    newIssues: [],
  });
  expect(await drifted()).toEqual({
    roles: [],
    login: [],
    invites: [],
    other: ["record:decisions:dec-a"],
    checked: [],
  });
  // The operation linked the pages that did not mention the decision yet.
  for (const slug of ["login", "checked"]) {
    expect((await useCases.readContent.getPage(slug))?.dependsOn).toContain(
      "dec-a",
    );
  }
  expect((await useCases.readContent.getPage("other"))?.body).toBe("15");
});

test("incorporate-decision leaves a page drifted for another decision", async () => {
  const { useCases, decide, drifted } = await open({
    roles: ["dec-a", "dec-b"],
    login: ["roles", "dec-b"],
  });
  await decide("dec-a", TEN);
  await decide("dec-b", { verdict: "Something else changed." });
  const { page } = await revisions(useCases);
  const { data } = await incorporate(useCases, "dec-a", {
    pages: [{ ...page("roles"), ...USE_TEN }],
    unchanged: ["login"],
  });
  const because = ["record:decisions:dec-b"];
  expect(data?.stillDrifted).toEqual([
    { page: "roles", because },
    { page: "login", because },
  ]);
  expect(await drifted()).toEqual({ roles: because, login: because });
});

test("incorporate-decision covers what a page depends on only through the decision", async () => {
  const { useCases, decide, drifted } = await open({ roles: ["dec-a"] });
  await decide("dec-new");
  await decide("dec-a", { ...TEN, dependsOn: ["dec-new", "dec-b"] });
  await useCases.savePage.upsertPage({
    slug: "unlinked",
    phase: "discuss",
    title: "Unlinked",
    summary: "",
    body: "",
  });
  await incorporate(useCases, "dec-a", { unchanged: ["roles", "unlinked"] });
  expect(await drifted("roles", "unlinked")).toEqual({
    roles: [],
    unlinked: [],
  });
});

test("incorporate-decision rejects a decision that is proposed or outdated", async () => {
  const { useCases, decide } = await open({ roles: ["dec-a"] });
  const { page, decision } = await revisions(useCases);
  const { revision } = decision("dec-a");
  await decide("dec-a", TEN);
  await decide("dec-b", { status: "proposed" });
  const pages = [{ ...page("roles"), ...USE_TEN }];
  const run = async (input: object) =>
    (await useCases.runOperation.runOperation("incorporate-decision", input))
      .conflicts;

  expect(await run({ decision: "dec-a", revision, pages })).toMatchObject([
    { on: "record:decisions:dec-a", currentRevision: expect.any(String) },
  ]);
  const proposed = await incorporate(useCases, "dec-b", { pages });
  expect(proposed.conflicts[0]?.reason).toContain("only proposed");
  const outdatedPage = await incorporate(useCases, "dec-a", {
    pages: [{ slug: "roles", revision: "old", body: "x" }],
    unchanged: [],
  });
  expect(outdatedPage.conflicts[0]?.on).toBe("page:roles");
  const missing = await incorporate(useCases, "dec-a", { unchanged: ["nope"] });
  expect(missing.conflicts).toMatchObject([{ on: "page:nope" }]);
  expect((await useCases.readContent.getPage("roles"))?.body).toBe("15");
});

const changedByTasks = async (useCases: UseCases) =>
  (await useCases.readSnapshot.getSnapshot()).signals.flatMap((s) =>
    s.tasks.map((t) => t.changed ?? []),
  );

const THREE = { roles: ["dec-a"], login: ["dec-a"], invites: ["dec-a"] };

test.each(["an external", "a built-in"])(
  "the task of a decision lists each page that %s agent applied it to",
  async (agent) => {
    const { useCases } = await open(THREE);
    await useCases.runOperation.runOperation("request-decision-task", {
      decision: "dec-a",
    });
    const work = await useCases.claimTasks.claimNext();
    // Only a built-in agent passes its claim.
    const claimId = agent === "a built-in" ? work?.claimId : undefined;
    const apply = async (slug: string, body: string) => {
      const { decision, page } = await revisions(useCases);
      const { conflicts } = await useCases.runOperation.runOperation(
        "incorporate-decision",
        {
          decision: "dec-a",
          revision: decision("dec-a").revision,
          pages: [{ ...page(slug), body }],
        },
        claimId,
      );
      expect(conflicts).toEqual([]);
    };
    await apply("roles", "10");
    expect(await changedByTasks(useCases)).toEqual([["page:roles"]]);
    await apply("roles", "10 minutes");
    await apply("login", "10");
    expect(await changedByTasks(useCases)).toEqual([
      ["page:roles", "page:login"],
    ]);
  },
);

test("without an unfinished task, applying a decision records nothing", async () => {
  const { useCases } = await open(THREE);
  await useCases.runOperation.runOperation("request-decision-task", {
    decision: "dec-a",
  });
  const work = await useCases.claimTasks.claimNext();
  await useCases.finishTasks.finish({
    claimId: work?.claimId ?? "",
    taskIds: work?.tasks.map((t) => t.id) ?? [],
    result: "done",
    summary: "Nothing to do",
  });
  const { page } = await revisions(useCases);
  const { conflicts } = await incorporate(useCases, "dec-a", {
    pages: [{ ...page("roles"), ...USE_TEN }],
  });
  expect(conflicts).toEqual([]);
  expect((await useCases.readContent.getPage("roles"))?.body).toBe("10");
  expect(await changedByTasks(useCases)).toEqual([[]]);
});

test("no page is edited if the task cannot remember it", async () => {
  const { repo, useCases } = await open(THREE);
  await useCases.runOperation.runOperation("request-decision-task", {
    decision: "dec-a",
  });
  const { page } = await revisions(useCases);
  repo.saveSignals = async () => {
    throw new Error("The disk is full.");
  };
  await expect(
    incorporate(useCases, "dec-a", {
      pages: [{ ...page("roles"), ...USE_TEN }],
    }),
  ).rejects.toThrow("The disk is full.");
  expect((await useCases.readContent.getPage("roles"))?.body).toBe("15");
});

test("validation warns about an accepted decision without a page", async () => {
  const { useCases, decide, savePage } = await open({ roles: ["dec-a"] });
  const warned = async () =>
    (await useCases.readSnapshot.getSnapshot()).validation.issues
      .filter((i) => i.code === "decision-without-page")
      .map((i) => i.artifactId);
  expect(await warned()).toEqual(["record:decisions:dec-b"]);

  await decide("dec-proposed", { status: "proposed" });
  await decide("dec-b", { affectsNoPage: true });
  expect(await warned()).toEqual([]);

  // Mentioning a decision in the text links it as well.
  await decide("dec-mentioned");
  expect(await warned()).toEqual(["record:decisions:dec-mentioned"]);
  await savePage("other", [], "See dec-mentioned.");
  expect(await warned()).toEqual([]);
});

test("a decision that belongs to a closed iteration needs no page", async () => {
  const [bundle] = EMBEDDED_PLAYBOOK_BUNDLES;
  const validate = bundle?.validators ?? [];
  const decision = {
    id: "dec-old",
    collection: "decisions",
    data: { ...DECISION, id: "dec-old" },
    updatedAt: "",
  };
  const codes = (closed: readonly string[]) =>
    validate
      .flatMap((check) =>
        check({
          pages: [],
          templates: [],
          records: { decisions: [decision] },
          iterations: [
            {
              id: "it-1",
              number: 1,
              closedAt: "",
              summary: "",
              pagesByPhase: {},
              collections: { decisions: closed },
            },
          ],
        }),
      )
      .map((i) => i.code);
  expect(codes([])).toEqual(["decision-without-page"]);
  expect(codes(["dec-old"])).toEqual([]);
});

test("the example in the extension guide works", async () => {
  const guide = await Bun.file(
    join(import.meta.dir, "../docs/user/how-to/extend-atelier.md"),
  ).text();
  const code = guide
    .split("```ts\n")
    .map((part) => part.split("```")[0] ?? "")
    .find((part) => part.includes("export const operations"));
  const dir = await workspace({
    review: new Bun.Transpiler({ loader: "ts" }).transformSync(code ?? ""),
  });
  const page = { slug: "a", phase: "discuss", title: "A", summary: "" };
  const useCases = openAsSam(dir, new InMemoryEventBus());
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { revision } = await useCases.savePage.upsertPage({
    ...page,
    body: "## Review\n\nOpen.\n",
  });
  const run = (input: object) =>
    cli(dir, "review", "mark-reviewed", "--json", JSON.stringify(input));

  const input = { slug: "a", revision, reviewer: "Sam" };
  expect((await run(input)).code).toBe(0);
  expect((await useCases.readContent.getPage("a"))?.body).toContain(
    "Reviewed by Sam.",
  );
  // The revision is outdated now, so nothing is saved.
  const again = await run({ ...input, reviewer: "Alex" });
  expect(again.code).toBe(1);
  expect((await useCases.readContent.getPage("a"))?.body).not.toContain("Alex");
});

test("context shows a decision, its revision, and the pages that depend on it", async () => {
  const { useCases, decide } = await open({ roles: ["dec-a"], other: [] });
  await decide("dec-a", TEN);
  const context = await useCases.readContent.getContextFor(
    "record:decisions:dec-a",
  );
  expect(context).toMatchObject({
    artifact: {
      revision: (await revisions(useCases)).decision("dec-a").revision,
    },
    directDownstreams: ["page:roles"],
  });
  expect(
    (await useCases.readContent.getContextFor("page:roles")).driftNode,
  ).toEqual({
    drifted: true,
    driftReasons: [
      expect.objectContaining({ upstreamId: "record:decisions:dec-a" }),
    ],
  });
});

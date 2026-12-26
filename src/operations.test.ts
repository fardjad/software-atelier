import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { PlaybookRegistry } from "./application/playbook-registry.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const dirs: string[] = [];
afterEach(async () => {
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
  const service = new AtelierService(
    new FilesystemWorkspaceRepository(dir, BUILTIN_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { playbooks: BUILTIN_PLAYBOOK_BUNDLES },
  );
  await service.ensureInitialized("A");
  const decide = (id: string, data: object = {}) =>
    service.upsertRecord(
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
    service.upsertPage({
      slug,
      phase: "discuss",
      docType: "note",
      title: slug,
      summary: "",
      body,
      dependsOn,
    });
  for (const [slug, dependsOn] of Object.entries(pages)) {
    await savePage(slug, dependsOn);
  }
  await service.markArtifactsReconciled();
  /** What each of these pages is outdated for. */
  const outdated = async (...slugs: readonly string[]) => {
    const { drift } = await service.getSnapshot();
    return Object.fromEntries(
      (slugs.length > 0 ? slugs : Object.keys(pages)).map((slug) => [
        slug,
        drift.nodes
          .find((n) => n.id === `page:${slug}`)
          ?.staleReasons.map((r) => r.upstreamId)
          .sort(),
      ]),
    );
  };
  return { dir, service, decide, savePage, outdated };
}

async function cli(dir: string, ...args: readonly string[]) {
  const proc = Bun.spawn(
    [process.execPath, "src/bin.ts", ...args, "--workspace", dir],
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
  const listed = await cli(dir, "operation", "list");
  expect(listed.stderr).toContain('extension "broken" was not loaded');
  expect(listed.stderr).toContain('already an operation named "count-pages"');
  expect(JSON.parse(listed.stdout)).toContainEqual({
    name: "count-pages",
    description: "Counts the pages.",
  });
  const [described, passed, conflict, notAnObject, unknown, skill, plainSkill] =
    await Promise.all([
      cli(dir, "operation", "describe", "count-pages"),
      cli(dir, "operation", "run", "count-pages", "--json", "{}"),
      cli(dir, "operation", "run", "count-pages", "--json", '{"atLeast":99}'),
      cli(dir, "operation", "run", "count-pages", "--json", "[]"),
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
  expect(unknown.stderr).toContain("Available:");
  expect(skill.stdout).toContain("| `count-pages` | Counts the pages. |");
  expect(plainSkill.stdout).not.toContain("count-pages");
}, 20_000);

test("a Playbook offers its operations only to initiatives that use it", () => {
  const [builtin] = BUILTIN_PLAYBOOK_BUNDLES;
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
    "Invalid operation name",
  );
  registry.register(bundle("one", "op-one"));
});

test("saving a page keeps its outdated mark, and aligning clears it", async () => {
  const { service, decide, savePage, outdated } = await open({
    roles: ["dec-a"],
  });
  const stale = { roles: ["record:decisions:dec-a"] };
  expect(await outdated()).toEqual({ roles: [] });
  await decide("dec-a", { verdict: "Expires after 10 minutes." });
  expect(await outdated()).toEqual(stale);

  await service.patchPage("roles", [{ find: "15", replace: "10" }]);
  await savePage("roles", ["dec-a"], "Only a typo was fixed");
  // Adding another link does not accept the change either.
  await savePage("roles", ["dec-a", "dec-b"]);
  expect(await outdated()).toEqual(stale);

  await service.markArtifactsReconciled(["page:roles"]);
  expect(await outdated()).toEqual({ roles: [] });
});

test("a page that a new decision affects stays outdated after an edit", async () => {
  const { decide, savePage, outdated } = await open({ roles: ["dec-a"] });
  await decide("dec-new");
  await decide("dec-a", { dependsOn: ["dec-new"] });
  const stale = ["record:decisions:dec-a", "record:decisions:dec-new"];
  expect(await outdated()).toEqual({ roles: stale });
  await savePage("roles", ["dec-a"], "Edited");
  expect(await outdated()).toEqual({ roles: stale });
});

test("a new page, or a link that an edit adds, does not start as outdated", async () => {
  const { decide, savePage, outdated } = await open({ roles: [] });
  await decide("dec-a", { verdict: "Changed before anything linked to it." });
  await savePage("roles", ["dec-a"]);
  await savePage("added", ["dec-a", "dec-b"]);
  expect(await outdated("roles", "added")).toEqual({ roles: [], added: [] });
});

/** Reads the revisions, so that a test can pass them on like an agent would. */
async function revisions(service: AtelierService) {
  const { pages, records } = await service.getSnapshot();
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

test("a change set saves everything, and keeps outdated marks", async () => {
  const { service, decide, outdated } = await open({
    roles: ["dec-a"],
    login: [],
  });
  await decide("dec-a", { verdict: "Expires after 10 minutes." });
  const { page, decision } = await revisions(service);
  const { conflicts, data } = await service.runOperation("apply-change-set", {
    pages: [
      { ...page("roles"), patches: [{ find: "15", replace: "10" }] },
      { ...page("login"), body: "New text", dependsOn: ["dec-a"] },
      { slug: "added", phase: "discuss", title: "Added", dependsOn: ["login"] },
    ],
    records: [{ ...decision("dec-b"), set: { title: "Renamed" } }],
  });
  expect(conflicts).toEqual([]);
  expect(data).toMatchObject({ outdated: ["page:roles"], newIssues: [] });

  const after = await revisions(service);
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
  expect((await service.getPage("roles"))?.body).toBe("10");
  expect((await service.getRecord("decisions", "dec-b"))?.data).toMatchObject({
    title: "Renamed",
    verdict: DECISION.verdict,
  });
  expect(await outdated("login", "added")).toEqual({ login: [], added: [] });
});

test("one bad edit in a change set changes nothing, and every problem is reported", async () => {
  const { dir, service, savePage } = await open({ roles: [], login: [] });
  const { page, decision } = await revisions(service);
  await savePage("login", [], "Changed by somebody else");
  const before = await service.getSnapshot();
  const { conflicts, data } = await service.runOperation("apply-change-set", {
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
  });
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
  const after = await service.getSnapshot();
  expect(after.pages).toEqual(before.pages);
  expect(after.records).toEqual(before.records);

  const typo = await cli(
    dir,
    ...["operation", "run", "apply-change-set", "--json", '{"page":[]}'],
  );
  expect(typo.stderr).toContain("The input is not valid");
}, 20_000);

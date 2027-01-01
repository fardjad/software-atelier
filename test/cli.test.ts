import { afterEach, expect, test } from "bun:test";
import { runHere } from "./support/program.ts";
import { closeServers, serverFor } from "./support/server.ts";
import { newWorkspace } from "./support/workspace.ts";

afterEach(closeServers);

/** The output and the exit code of a command, with its result as JSON. */
async function run(dir: string, ...args: readonly string[]) {
  await serverFor(dir);
  return runHere([...args, "--format", "json", "--workspace", dir]);
}

/** A workspace with an initiative, and what a command that works prints. */
async function setup() {
  const dir = newWorkspace();
  const cli = async (...args: readonly string[]) => {
    const { out, err, code } = await run(dir, ...args);
    if (code !== 0) throw new Error(err);
    return JSON.parse(out);
  };
  await cli("init", "--title", "Payments");
  const save = (slug: string, title: string, ...more: readonly string[]) =>
    cli(
      ...["page", "upsert", "--slug", slug, "--phase", "discover"],
      ...["--title", title, ...more],
    );
  return { dir, cli, save, run: run.bind(null, dir) };
}

test("page patch --section replaces or appends to a section", async () => {
  const { cli, save } = await setup();
  const patchAlpha = (...args: readonly string[]) =>
    cli("page", "patch", "p", "--section", "Alpha", ...args);
  await save("p", "P", "--body", "## Alpha\n\nold");
  await patchAlpha("--replace", "new");
  await patchAlpha("--append", "--replace", "more");

  expect((await cli("page", "get", "p")).body).toBe("## Alpha\n\nnew\nmore");
});

test("page upsert --depends-on '' clears dependencies while omitting it keeps them", async () => {
  const { cli, save } = await setup();
  const dependencies = async () => (await cli("page", "get", "b")).dependsOn;
  await save("a", "A");
  await save("b", "B", "--depends-on", "a");
  await save("b", "B2");
  expect(await dependencies()).toEqual(["a"]);
  await save("b", "B3", "--depends-on", "");
  expect(await dependencies()).toBeUndefined();
});

test("page upsert keeps the text and the summary that it does not get, and clears empty ones", async () => {
  const { cli, save } = await setup();
  const saved = async () => {
    const { title, summary, body } = await cli("page", "get", "a");
    return { title, summary, body };
  };
  await save("a", "A", "--summary", "About A", "--body", "Text of A");
  await save("a", "A2");
  expect(await saved()).toEqual({
    title: "A2",
    summary: "About A",
    body: "Text of A",
  });
  await save("a", "A2", "--summary", "", "--body", "");
  expect(await saved()).toEqual({ title: "A2", summary: "", body: "" });
});

test("page delete lists what goes first, and needs the user for what they accepted", async () => {
  const { dir, save, run } = await setup();
  await save("slow", "Slow", "--type", "problem-brief");
  const decision = {
    ...{ title: "Use a cache", verdict: "Yes", problems: ["slow"] },
    ...{ status: "accepted", approval: { kind: "quote", quote: "Yes" } },
  };
  await run(
    ...["hyperagentic", "record", "upsert", "decisions"],
    ...["--json", JSON.stringify(decision)],
  );
  const drop = (...args: readonly string[]) =>
    runHere(["page", "delete", "slow", ...args, "--workspace", dir]);
  const { out } = await drop("--preview");
  const revision = out.match(/--if-revision (\w+)/)?.[1] ?? "";
  expect(out).toBe(
    `Nothing was changed. This would happen:
Deleted:
- Page "Slow" (slow)
- Decision "Use a cache"
The user accepted some of this, so it needs --basis.
To delete exactly this, pass --if-revision ${revision}.
`,
  );
  expect((await drop()).err).toContain("--basis");
  const basis = JSON.stringify({ kind: "quote", quote: "Delete it" });
  expect((await drop("--basis", basis, "--if-revision", revision)).out).toBe(
    `Deleted:
- Page "Slow" (slow)
- Decision "Use a cache"
`,
  );
  expect((await run("page", "get", "slow")).code).toBe(1);
});

test("an empty value for an option that takes a list is refused", async () => {
  const { cli, save, run } = await setup();
  await save("a", "A", "--body", "Body of A");
  await save("b", "B", "--depends-on", "a", "--body", "Body of B");
  await save("a", "A updated", "--body", "New body");

  for (const [option, ...args] of [
    ["--id", "reconcile", "--id", ""],
    ["--phases", "initiative", "update", "--phases", " , "],
    ["--kind", "search", "A", "--kind", ""],
  ] as const) {
    const { err, code } = await run(...args);
    expect([option, code]).toEqual([option, 1]);
    expect(err).toContain(`${option} must not be empty`);
  }
  // `reconcile` must not have taken it for all of them.
  const { drifted } = await cli("drift");
  expect(drifted.map((d: { id: string }) => d.id)).toContain("page:b");
});

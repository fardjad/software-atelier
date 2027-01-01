import { afterEach, expect, test } from "bun:test";
import { testProgram } from "./support/allowed-extensions.ts";
import { runHere } from "./support/program.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";
import { newWorkspace } from "./support/workspace.ts";

afterEach(closeWebApps);

/** The output and the exit code of a command, with its result as JSON. */
async function run(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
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

test("the program starts, prints to the two outputs, and ends with a code", async () => {
  const dir = newWorkspace();
  await webAppFor(dir);
  const start = async (...args: readonly string[]) => {
    const child = Bun.spawn(
      [process.execPath, ...testProgram(...args, "--workspace", dir)],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { out, err, code };
  };
  const list = ["initiative", "list", "--format", "json"];
  expect(await start(...list)).toMatchObject({ err: "", code: 0 });
  const failed = await start("page", "get", "nowhere");
  expect([failed.code, failed.out]).toEqual([1, ""]);
  expect(failed.err).toContain("no initiative yet");
});

test("page patch --section replaces or appends to a section", async () => {
  const { cli, save } = await setup();
  const patchAlpha = (...args: readonly string[]) =>
    cli("page", "patch", "p", "--section", "Alpha", ...args);
  await save("p", "P", "--body", "## Alpha\n\nold\n\n## Beta\n\nkeep");
  await patchAlpha("--replace", "new");
  await patchAlpha("--append", "--replace", "more");

  const { body } = await cli("page", "get", "p");
  expect(body).not.toContain("old");
  expect(body).toMatch(/## Alpha\s+new\s+more\s+## Beta\s+keep/);
});

test("Hyperagentic records a measure by its plan id and rejects invalid replacements", async () => {
  const { cli, run } = await setup();
  const measures = (action: string, ...args: readonly string[]) =>
    ["hyperagentic", "record", action, "measures", ...args] as const;
  const measure = {
    id: "complaints",
    name: "Complaints per week",
    target: "0",
    observed: "1",
    status: "at-risk",
  };
  const upsert = (input: object) =>
    measures("upsert", "--id", "complaints", "--json", JSON.stringify(input));
  await cli(...upsert(measure));
  expect((await run(...upsert({ ...measure, status: "unknown" }))).code).toBe(
    1,
  );
  expect((await cli(...measures("get", measure.id))).data).toMatchObject(
    measure,
  );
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

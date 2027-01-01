import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testProgram } from "./support/allowed-extensions.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

test("page patch --section replaces or appends to a section", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    await webAppFor(dir);
    const proc = Bun.spawn(
      [
        ...[process.execPath, ...testProgram(...args)],
        ...["--format", "json", "--workspace", dir],
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(stderr);
    return JSON.parse(stdout) as { readonly body: string };
  };
  const patchAlpha = (...args: string[]) =>
    cli("page", "patch", "p", "--section", "Alpha", ...args);

  try {
    await cli("init", "--title", "Payments");
    await cli(
      "page",
      "upsert",
      ...["--slug", "p", "--phase", "discover", "--title", "P"],
      ...["--body", "## Alpha\n\nold\n\n## Beta\n\nkeep"],
    );
    await patchAlpha("--replace", "new");
    await patchAlpha("--append", "--replace", "more");

    const { body } = await cli("page", "get", "p");
    expect(body).not.toContain("old");
    expect(body).toMatch(/## Alpha\s+new\s+more\s+## Beta\s+keep/);
  } finally {
    await closeWebApps();
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

test("Hyperagentic records a measure by its plan id and rejects invalid replacements", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    await webAppFor(dir);
    const proc = Bun.spawn(
      [
        ...[process.execPath, ...testProgram(...args)],
        ...["--format", "json", "--workspace", dir],
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, code };
  };
  const save = (input: object) =>
    cli(
      "hyperagentic",
      "record",
      "upsert",
      "measures",
      "--id",
      "complaints",
      "--json",
      JSON.stringify(input),
    );
  try {
    await cli("init", "--title", "Payments");
    const measure = {
      id: "complaints",
      name: "Complaints per week",
      target: "0",
      observed: "1",
      status: "at-risk",
    };
    const saved = await save(measure);
    expect([saved.code, saved.stderr]).toEqual([0, ""]);
    expect((await save({ ...measure, status: "unknown" })).code).toBe(1);
    const got = await cli(
      "hyperagentic",
      "record",
      "get",
      "measures",
      measure.id,
    );
    expect(JSON.parse(got.stdout).data).toMatchObject(measure);
  } finally {
    await closeWebApps();
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

test("page upsert --depends-on '' clears dependencies while omitting it keeps them", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    await webAppFor(dir);
    const proc = Bun.spawn(
      [
        ...[process.execPath, ...testProgram(...args)],
        ...["--format", "json", "--workspace", dir],
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(stderr);
    return JSON.parse(stdout) as { readonly dependsOn?: readonly string[] };
  };

  try {
    await cli("init", "--title", "Payments");
    await cli(
      "page",
      "upsert",
      ...["--slug", "a", "--phase", "discover", "--title", "A"],
    );
    await cli(
      "page",
      "upsert",
      ...["--slug", "b", "--phase", "discover", "--title", "B"],
      ...["--depends-on", "a"],
    );
    expect((await cli("page", "get", "b")).dependsOn).toEqual(["a"]);

    await cli(
      "page",
      "upsert",
      ...["--slug", "b", "--phase", "discover", "--title", "B2"],
    );
    expect((await cli("page", "get", "b")).dependsOn).toEqual(["a"]);

    await cli(
      "page",
      "upsert",
      ...["--slug", "b", "--phase", "discover", "--title", "B3"],
      ...["--depends-on", ""],
    );
    expect((await cli("page", "get", "b")).dependsOn).toBeUndefined();
  } finally {
    await closeWebApps();
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

test("reconcile --id '' and other empty list options are refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    await webAppFor(dir);
    const proc = Bun.spawn(
      [
        ...[process.execPath, ...testProgram(...args)],
        ...["--format", "json", "--workspace", dir],
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout, stderr, code };
  };

  try {
    await cli("init", "--title", "Payments");
    await cli(
      "page",
      "upsert",
      ...["--slug", "a", "--phase", "discover", "--title", "A"],
      ...["--body", "Body of A"],
    );
    await cli(
      "page",
      "upsert",
      ...["--slug", "b", "--phase", "discover", "--title", "B"],
      ...["--depends-on", "a"],
      ...["--body", "Body of B"],
    );
    await cli(
      "page",
      "upsert",
      ...["--slug", "a", "--phase", "discover", "--title", "A updated"],
      ...["--body", "New body"],
    );

    const emptyId = await cli("reconcile", "--id", "");
    expect(emptyId.code).toBe(1);
    expect(emptyId.stderr).toContain("--id must not be empty");

    const drift = JSON.parse((await cli("drift")).stdout) as {
      readonly drifted: readonly { readonly id: string }[];
    };
    expect(drift.drifted.map((d) => d.id)).toContain("page:b");

    const emptyPhases = await cli("initiative", "update", "--phases", " , ");
    expect(emptyPhases.code).toBe(1);
    expect(emptyPhases.stderr).toContain("--phases must not be empty");

    const emptyKind = await cli("search", "A", "--kind", "");
    expect(emptyKind.code).toBe(1);
    expect(emptyKind.stderr).toContain("--kind must not be empty");
  } finally {
    await closeWebApps();
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

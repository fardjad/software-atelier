import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("page patch --section replaces or appends to a section", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    const proc = Bun.spawn(
      [
        ...[process.execPath, "run", "src/bin.ts", ...args],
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
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

test("impact save checks everything before it saves", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    const proc = Bun.spawn(
      [
        ...[process.execPath, "run", "src/bin.ts", ...args],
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
    cli("impact", "save", "--json", JSON.stringify(input));
  const summary = async () =>
    JSON.parse((await cli("impact", "get")).stdout).summary;

  try {
    await cli("init", "--title", "Payments");
    const without = await save({ summary: "Lost" });
    expect(without.code).toBe(1);
    expect(without.stderr).toContain("recordedMeasures");
    expect(await summary()).toBe("");

    const measure = { id: "m", name: "Complaints", status: "met" };
    const saved = await save({ summary: "Good", recordedMeasures: [measure] });
    expect([saved.code, saved.stderr]).toEqual([0, ""]);
    expect(await summary()).toBe("Good");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

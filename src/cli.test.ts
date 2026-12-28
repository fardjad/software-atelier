import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("patch-page --section replaces or appends to a section", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-cli-"));
  const cli = async (...args: string[]) => {
    const proc = Bun.spawn(
      [process.execPath, "run", "src/bin.ts", ...args, "--workspace", dir],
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

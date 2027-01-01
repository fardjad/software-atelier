import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  captureGitBaseline,
  diffGitBaseline,
} from "../../src/infrastructure/controller/git-baseline.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function git(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${await new Response(proc.stderr).text()}`,
    );
  }
  return (await new Response(proc.stdout).text()).trim();
}

async function initRepo() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-git-baseline-"));
  dirs.push(dir);
  await git(dir, "init", "-b", "main");
  await git(dir, "config", "user.email", "test@example.com");
  await git(dir, "config", "user.name", "Test");
  await writeFile(join(dir, "a.txt"), "v1\n");
  await git(dir, "add", "a.txt");
  await git(dir, "commit", "-m", "init");
  return dir;
}

test("diffGitBaseline detects clean state, working-tree edit, and MM staged-only edit", async () => {
  const dir = await initRepo();
  const base = await captureGitBaseline(dir);
  expect(base).not.toBeNull();
  if (!base) return;

  // Clean -> valid, no changes
  expect(await diffGitBaseline(dir, base)).toEqual({
    valid: true,
    changed: [],
  });

  // Working-tree edit -> detected
  await writeFile(join(dir, "a.txt"), "v2-worktree\n");
  const d1 = await diffGitBaseline(dir, base);
  expect(d1).toEqual({ valid: true, changed: ["a.txt"] });

  // Capture baseline with MM state, then change ONLY the staged index blob (keep working tree identical)
  await git(dir, "add", "a.txt");
  await writeFile(join(dir, "a.txt"), "v3-worktree\n");
  const mmBase = await captureGitBaseline(dir);
  expect(mmBase).not.toBeNull();
  if (!mmBase) return;

  // Replace only the staged index blob while keeping working tree and MM status identical
  await writeFile(join(dir, "a.txt"), "v2b-staged\n");
  await git(dir, "add", "a.txt");
  await writeFile(join(dir, "a.txt"), "v3-worktree\n");
  const d2 = await diffGitBaseline(dir, mmBase);
  expect(d2).toEqual({ valid: true, changed: ["a.txt"] });
});

test("diffGitBaseline invalidates on branch switch at same SHA and detects same-ref advance/reset", async () => {
  const dir = await initRepo();
  const base = await captureGitBaseline(dir);
  expect(base).not.toBeNull();
  if (!base) return;

  // Branch switch at the exact same SHA -> invalid (must fall back to empty context)
  await git(dir, "checkout", "-b", "other");
  expect(await diffGitBaseline(dir, base)).toEqual({ valid: false });

  // Switch back to main and advance HEAD with a commit -> valid with changed path
  await git(dir, "checkout", "main");
  await writeFile(join(dir, "b.txt"), "hello\n");
  await git(dir, "add", "b.txt");
  await git(dir, "commit", "-m", "add b");
  const dAdv = await diffGitBaseline(dir, base);
  expect(dAdv).toEqual({ valid: true, changed: ["b.txt"] });

  // Same-ref reset back to earlier commit -> valid with changed path
  const afterAdv = await captureGitBaseline(dir);
  expect(afterAdv).not.toBeNull();
  if (!afterAdv) return;
  await git(dir, "reset", "--hard", "HEAD~1");
  const dReset = await diffGitBaseline(dir, afterAdv);
  expect(dReset).toEqual({ valid: true, changed: ["b.txt"] });
});

test("captureGitBaseline returns null outside a Git repository", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-no-git-"));
  dirs.push(dir);
  expect(await captureGitBaseline(dir)).toBeNull();
});

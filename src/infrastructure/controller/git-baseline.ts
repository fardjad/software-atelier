import { stat } from "node:fs/promises";
import { join } from "node:path";

/** Snapshot of repository state at task finish for validating warm context reuse. */
export interface GitBaseline {
  /** Checked-out symbolic ref (e.g. `refs/heads/main`), or `"DETACHED"`. */
  readonly ref: string;
  /** Full commit SHA of `HEAD`. */
  readonly head: string;
  /** Staged index blob SHAs by path (from `git diff --cached --raw -z`). */
  readonly indexHashes: ReadonlyMap<string, string>;
  /** Dirty/untracked working-tree fingerprints by path. */
  readonly worktree: ReadonlyMap<string, string>;
}

export type GitBaselineDiff =
  | { readonly valid: true; readonly changed: readonly string[] }
  | { readonly valid: false };

async function runGit(
  cwd: string,
  args: readonly string[],
): Promise<{
  readonly ok: boolean;
  readonly code: number;
  readonly out: string;
}> {
  try {
    const proc = Bun.spawn(["git", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = await new Response(proc.stdout).text();
    const code = await proc.exited;
    return { ok: code === 0, code, out };
  } catch {
    return { ok: false, code: -1, out: "" };
  }
}

/** Captures the current Git baseline, or returns null if Git fails. */
export async function captureGitBaseline(
  cwd: string,
): Promise<GitBaseline | null> {
  const headRes = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
  if (!headRes.ok) return null;
  const head = headRes.out.trim();
  if (!head) return null;

  const refRes = await runGit(cwd, ["symbolic-ref", "-q", "HEAD"]);
  if (!refRes.ok && refRes.code !== 1) return null;
  const ref = refRes.ok ? refRes.out.trim() : "DETACHED";

  const cachedRes = await runGit(cwd, [
    "diff",
    "--cached",
    "--raw",
    "--no-renames",
    "-z",
  ]);
  if (!cachedRes.ok) return null;
  const indexHashes = new Map<string, string>();
  const cachedParts = cachedRes.out.split("\0");
  for (let i = 0; i + 1 < cachedParts.length; i += 2) {
    const meta = cachedParts[i];
    const path = cachedParts[i + 1];
    if (!meta || !path) continue;
    // Format: :oldMode newMode oldSha newSha status
    const fields = meta.split(" ");
    const newSha = fields[3] ?? "";
    const status = fields[4] ?? "";
    indexHashes.set(path, `${status}:${newSha}`);
  }

  const statusRes = await runGit(cwd, [
    "status",
    "--porcelain=v1",
    "--no-renames",
    "-z",
    "-uall",
  ]);
  if (!statusRes.ok) return null;
  const worktree = new Map<string, string>();
  const entries = statusRes.out.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.length < 4) continue;
    const xy = entry.slice(0, 2);
    const path = entry.slice(3);
    // Renamed/copied entries have an extra NUL-terminated original path.
    if (xy.includes("R") || xy.includes("C")) i++;
    let stamp = "missing";
    try {
      const info = await stat(join(cwd, path));
      stamp = `${info.mtimeMs}:${info.size}`;
    } catch {
      // Deleted in working tree.
    }
    worktree.set(path, `${xy}:${stamp}`);
  }

  return { ref, head, indexHashes, worktree };
}

/**
 * Compares the current repository state against `prev`.
 * Returns `{ valid: false }` on any Git error or checked-out ref change (even at the same SHA).
 */
export async function diffGitBaseline(
  cwd: string,
  prev: GitBaseline,
): Promise<GitBaselineDiff> {
  const curr = await captureGitBaseline(cwd);
  if (!curr) return { valid: false };
  if (curr.ref !== prev.ref) return { valid: false };

  const changed = new Set<string>();
  if (curr.head !== prev.head) {
    const diffRes = await runGit(cwd, [
      "diff",
      "--name-only",
      "-z",
      prev.head,
      curr.head,
    ]);
    if (!diffRes.ok) return { valid: false };
    for (const path of diffRes.out.split("\0")) {
      if (path) changed.add(path);
    }
  }

  for (const [path, val] of prev.indexHashes) {
    if (curr.indexHashes.get(path) !== val) changed.add(path);
  }
  for (const [path, val] of curr.indexHashes) {
    if (prev.indexHashes.get(path) !== val) changed.add(path);
  }

  for (const [path, val] of prev.worktree) {
    if (curr.worktree.get(path) !== val) changed.add(path);
  }
  for (const [path, val] of curr.worktree) {
    if (prev.worktree.get(path) !== val) changed.add(path);
  }

  return { valid: true, changed: [...changed].toSorted() };
}

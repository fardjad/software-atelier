import { existsSync } from "node:fs";
import { copyFile, mkdir, rm, stat, utimes } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import type { CheckVersions } from "../../../application/workspace/index.ts";
import type {
  AtelierChanges,
  AtelierRepository,
} from "../../shared/atelier-adapters.ts";
import { DOTENV_PATH } from "../../shared/dotenv.ts";
import { DISK } from "../persistence/disk.ts";
import { changesPlace, listOn, localPath } from "../persistence/local-files.ts";

/** What changed while an agent worked, without what the agent said about it. */
interface DetectedChanges {
  /** Project files, relative to the project folder. */
  readonly files: readonly string[];
  /** Pages and records, such as `page:goals`. */
  readonly artifacts: readonly string[];
  /** The length of the changes themselves, in characters. */
  readonly size: number;
}

/** Larger new files are left out, because each version would be stored. */
const MAX_NEW_FILE = 5 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

/** Agents read these changes, so files that may hold secrets never become part of them. */
const NO_DOTENV = [".env*", "*.env", "*.env.*", ".env*/**"].map(
  (glob) => `:(exclude,glob,icase)**/${glob}`,
);

interface Moment {
  /** Null if the project is not in a Git repository. */
  readonly project: string | null;
  readonly workspace: string;
  /** The id at that time, because it is in the paths of the workspace. */
  readonly initiativeId?: string;
}

interface TaskChanges {
  readonly before: Moment;
  readonly after: Moment;
  readonly initiativeId: string;
  readonly collection?: string;
}

interface Changed {
  readonly tree: "project" | "workspace";
  readonly path: string;
  /** How agents call it: a path, `page:<slug>`, or `record:<collection>:<id>`. */
  readonly name: string;
}

type ChangeWorkspace = Pick<CheckVersions, "checkVersions"> &
  Pick<AtelierRepository, "findInitiative">;

/**
 * Uses Git to compare the files of the project and of an initiative. Everything it stores is in a
 * repository of its own in the workspace, so the repository of the project stays as it is.
 */
export class GitChangeTracker implements AtelierChanges {
  readonly #workspaceDir: string;
  readonly #dir: string;
  readonly #workspace: ChangeWorkspace;
  #project:
    | Promise<{ root: string; objects: string; index: string } | null>
    | undefined;

  constructor(workspaceDir: string, workspace: ChangeWorkspace) {
    this.#workspace = workspace;
    this.#workspaceDir = workspaceDir;
    this.#dir = join(workspaceDir, ".local", "agents", "changes");
  }

  async remember(claimId: string, initiativeId: string): Promise<void> {
    try {
      const moment = await this.#capture(initiativeId);
      await this.#write("claims", claimId, moment);
    } catch {
      // Without Git, the agent says itself what it changed.
    }
  }

  async detect(claimId: string, initiativeId: string, collection?: string) {
    try {
      const moment = await this.#read<Moment>("claims", claimId);
      if (!moment) {
        // Claimed before Atelier kept track, so start with the next result.
        await this.remember(claimId, initiativeId);
        return null;
      }
      const after = await this.#capture(initiativeId);
      const { initiativeId: idBefore = initiativeId } = moment;
      const before =
        idBefore === initiativeId
          ? moment
          : // With another id, every page and record would look changed. The project is as it was.
            { ...moment, workspace: after.workspace };
      const task: TaskChanges = {
        before,
        after,
        initiativeId,
        ...(collection ? { collection } : {}),
      };
      const changed = await this.#changed(task);
      const changes: DetectedChanges = {
        files: changed.filter((c) => c.tree === "project").map((c) => c.name),
        artifacts: changed
          .filter((c) => c.tree === "workspace")
          .map((c) => c.name),
        size: (await this.#patch(task, changed)).length,
      };
      return {
        changes,
        keep: async (taskIds: readonly string[]) => {
          for (const id of taskIds) await this.#write("tasks", id, task);
          await this.#write("claims", claimId, after);
        },
      };
    } catch {
      return null;
    }
  }

  async read(taskId: string, only?: string): Promise<string | null> {
    try {
      const task = await this.#read<TaskChanges>("tasks", taskId);
      if (!task) return null;
      const changed = await this.#changed(task);
      return await this.#patch(
        task,
        only ? changed.filter((c) => c.name === only) : changed,
      );
    } catch {
      return null;
    }
  }

  async #changed(task: TaskChanges): Promise<readonly Changed[]> {
    const names = async (tree: Changed["tree"]) => {
      const [from, to] = [task.before[tree], task.after[tree]];
      if (!from || !to || from === to) return [];
      const out = await this.#git([
        "diff-tree",
        "-r",
        "-z",
        "--name-only",
        "--no-renames",
        from,
        to,
      ]);
      return out.split("\0").filter(Boolean);
    };
    const [project, workspace] = await Promise.all([
      names("project"),
      names("workspace"),
    ]);
    return [
      ...project.map((path) => ({
        tree: "project" as const,
        path,
        name: path,
      })),
      ...workspace.flatMap((path): Changed[] => {
        const own = path.slice(`initiatives/${task.initiativeId}/`.length);
        const page = /^pages\/(.+)\.md$/.exec(own);
        const record = /^records\/([^/]+)\/(.+)\.json$/.exec(own);
        if (page) return [{ tree: "workspace", path, name: `page:${page[1]}` }];
        if (!record || record[1] === task.collection) return [];
        const name = `record:${record[1]}:${record[2]}`;
        return [{ tree: "workspace", path, name }];
      }),
    ];
  }

  async #patch(
    task: TaskChanges,
    changed: readonly Changed[],
  ): Promise<string> {
    const parts = await Promise.all(
      (["project", "workspace"] as const).map(async (tree) => {
        const paths = changed.filter((c) => c.tree === tree).map((c) => c.path);
        const [from, to] = [task.before[tree], task.after[tree]];
        if (paths.length === 0 || !from || !to) return "";
        return this.#git([
          "--literal-pathspecs",
          "diff-tree",
          "-r",
          "-p",
          "--no-renames",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          from,
          to,
          "--",
          ...paths,
        ]);
      }),
    );
    return parts.join("");
  }

  async #capture(initiativeId: string): Promise<Moment> {
    await this.#ensureRepository();
    const [project, workspace] = await Promise.all([
      this.#captureProject(),
      this.#captureInitiative(initiativeId),
    ]);
    return { project, workspace, initiativeId };
  }

  async #captureProject(): Promise<string | null> {
    const project = await this.#findProject();
    if (!project) return null;
    const { root, index } = project;
    // Git says where the project really is, also if somebody opened it through a link.
    const folder = await DISK.realPath(dirname(this.#workspaceDir));
    // Git names paths with `/`, also on Windows.
    const own = relative(root, join(folder, basename(this.#workspaceDir)))
      .split(sep)
      .join("/");
    return this.#withIndex(
      join(this.#dir, "project.index"),
      index,
      async (env) => {
        const git = (args: readonly string[], input?: string) =>
          this.#git([`--work-tree=${root}`, ...args], {
            cwd: root,
            env,
            input,
          });
        // Git refuses to update an empty index, which a new repository has.
        if (await git(["ls-files", "-z"])) {
          await git([
            "add",
            "-u",
            "--",
            ".",
            `:(exclude,literal)${own}`,
            ...NO_DOTENV,
          ]);
        }
        const listed = await git([
          "ls-files",
          "-z",
          "--others",
          "--exclude-standard",
        ]);
        const added: string[] = [];
        for (const path of listed.split("\0")) {
          // A path that ends with a slash is another repository.
          if (!path || path.endsWith("/") || DOTENV_PATH.test(path)) continue;
          if (path.startsWith(`${own}/`)) continue;
          const info = await stat(join(root, path)).catch(() => null);
          if (info && info.size <= MAX_NEW_FILE) added.push(path);
        }
        if (added.length > 0) {
          await git(
            [
              "--literal-pathspecs",
              "add",
              "--pathspec-from-file=-",
              "--pathspec-file-nul",
            ],
            added.join("\0"),
          );
        }
        return (await git(["write-tree"])).trim();
      },
    );
  }

  async #captureInitiative(initiativeId: string): Promise<string> {
    const paths = ["pages", "records"]
      .map((name) => join("initiatives", initiativeId, name))
      .filter((path) => existsSync(join(this.#workspaceDir, path)));
    const found = await this.#workspace.findInitiative(initiativeId);
    if (!found) throw new Error(`Initiative "${initiativeId}" not found`);
    const index = await localPath(
      changesPlace(this.#workspaceDir),
      found.localName,
      listOn(DISK),
    );
    return this.#withIndex(index, null, async (env) => {
      const git = (args: readonly string[]) =>
        this.#git([`--work-tree=${this.#workspaceDir}`, ...args], {
          cwd: this.#workspaceDir,
          env,
        });
      if (paths.length > 0) await git(["add", "-A", "-f", "--", ...paths]);
      return (await git(["write-tree"])).trim();
    });
  }

  /**
   * Works on a copy of the last index, because several agents can do this at once. The index
   * remembers which files are unchanged, so only changed ones are read again.
   */
  async #withIndex<T>(
    last: string,
    seed: string | null,
    fn: (env: Record<string, string>) => Promise<T>,
  ): Promise<T> {
    const own = `${last}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    try {
      const from = existsSync(last) ? last : seed;
      if (from && existsSync(from)) {
        const { atime, mtime } = await stat(from);
        await copyFile(from, own);
        // Git reads a file again if it is not older than the index. With the time of the copy, it
        // would miss a change that was made in the same second and kept the size.
        await utimes(own, atime, mtime);
      }
      const result = await fn({ GIT_INDEX_FILE: own });
      await DISK.rename(own, last);
      return result;
    } finally {
      await rm(own, { force: true });
      await rm(`${own}.lock`, { force: true });
    }
  }

  async #ensureRepository(): Promise<void> {
    await this.#workspace.checkVersions();
    const repository = join(this.#dir, "git");
    const project = await this.#findProject();
    if (!existsSync(join(repository, "HEAD"))) {
      await mkdir(this.#dir, { recursive: true });
      const format = project
        ? (
            await run(["rev-parse", "--show-object-format"], {
              cwd: project.root,
            })
          ).trim()
        : "sha1";
      await run(
        ["init", "--quiet", "--bare", `--object-format=${format}`, repository],
        { cwd: this.#dir },
      );
    }
    if (project) {
      // Files that are already in the repository of the project are not stored again.
      await Bun.write(
        join(repository, "objects", "info", "alternates"),
        `${project.objects}\n`,
      );
      const exclude = join(dirname(project.objects), "info", "exclude");
      if (existsSync(exclude)) {
        await copyFile(exclude, join(repository, "info", "exclude"));
      }
    }
  }

  #findProject() {
    this.#project ??= (async () => {
      const cwd = dirname(this.#workspaceDir);
      const paths = await run(
        [
          "rev-parse",
          "--path-format=absolute",
          "--show-toplevel",
          "--git-path",
          "objects",
          "--git-path",
          "index",
        ],
        { cwd },
      ).catch(() => null);
      const [root, objects, index] = paths?.split("\n") ?? [];
      return root && objects && index ? { root, objects, index } : null;
    })();
    return this.#project;
  }

  #git(args: readonly string[], options: RunOptions = {}): Promise<string> {
    return run([`--git-dir=${join(this.#dir, "git")}`, ...args], {
      cwd: this.#dir,
      ...options,
    });
  }

  async #read<T>(kind: "claims" | "tasks", id: string): Promise<T | null> {
    const file = Bun.file(this.#file(kind, id));
    return (await file.exists()) ? ((await file.json()) as T) : null;
  }

  async #write(kind: "claims" | "tasks", id: string, data: object) {
    await this.#workspace.checkVersions();
    await Bun.write(this.#file(kind, id), JSON.stringify(data));
  }

  #file(kind: "claims" | "tasks", id: string): string {
    if (!/^[\w.-]+$/.test(id)) throw new Error(`Invalid id "${id}"`);
    return join(this.#dir, kind, `${id}.json`);
  }
}

interface RunOptions {
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly input?: string | undefined;
}

async function run(
  args: readonly string[],
  { cwd, env, input }: RunOptions,
): Promise<string> {
  // A Git hook that started this process sets variables that point to the project.
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const git = Bun.spawn(
    [
      "git",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.quotePath=false",
      ...args,
    ],
    {
      ...(cwd ? { cwd } : {}),
      env: { ...inherited, ...env, GIT_OPTIONAL_LOCKS: "0" },
      stdin: input === undefined ? "ignore" : new Blob([input]),
      stdout: "pipe",
      stderr: "ignore",
      timeout: TIMEOUT_MS,
    },
  );
  const [out, code] = await Promise.all([
    new Response(git.stdout).text(),
    git.exited,
  ]);
  if (code !== 0) throw new Error(`git ${args[0]} failed`);
  return out;
}

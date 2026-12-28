/** A change of several files is finished after a crash, and no reader sees only a part of it. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, cp, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "./infrastructure/persistence/filesystem-repository.ts";
import {
  DISK,
  type Disk,
  journalPath,
} from "./infrastructure/persistence/unfinished-change.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";
import { MANY, manyPage } from "./testing/many-pages.ts";

const ROOT = join(import.meta.dir, "..");
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function open(dir: string, disk: Disk = DISK) {
  const repo = new FilesystemRepository(
    dir,
    EMBEDDED_PLAYBOOK_BUNDLES,
    undefined,
    disk,
  );
  const events = new InMemoryEventBus();
  const service = new AtelierService(repo, events, {
    playbooks: EMBEDDED_PLAYBOOK_BUNDLES,
  });
  return { repo, events, service };
}

const page = (slug: string, body: string) => ({
  slug,
  phase: "discuss",
  title: slug,
  summary: "",
  body,
});

const temporary = async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-crash-"));
  dirs.push(dir);
  return dir;
};

/** The initiative "a" has four pages and a saved key. "other" is open. */
let template: string | undefined;
async function workspace(): Promise<string> {
  if (!template) {
    template = await mkdtemp(join(tmpdir(), "atelier-template-"));
    const { service, repo } = open(template);
    await service.createInitiative({ title: "A" });
    for (const slug of ["one", "two", "three", "gone"]) {
      await service.upsertPage(page(slug, "Old."));
    }
    const found = await repo.findInitiative("a");
    await service.changeSavedKeys(found?.localName ?? "", { add: ["a/key"] });
    await service.createInitiative({ title: "Other" });
  }
  const dir = await temporary();
  await cp(template, dir, { recursive: true });
  return dir;
}

async function spawn(args: readonly string[]) {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return {
    out,
    err,
    code: child.exitCode,
    signal: child.signalCode,
    replaced: out.split("\n").filter(Boolean),
  };
}

const run = (action: string, dir: string, stop: number | "journal" | "" = "") =>
  spawn(["src/testing/change-process.ts", action, dir, String(stop)]);

async function cli(dir: string, ...args: readonly string[]) {
  const result = await spawn(["src/bin.ts", ...args, "--workspace", dir]);
  expect([result.code, result.err]).toEqual([0, ""]);
  return result.out;
}

/** Every file with its content, apart from the lock. */
async function contentOf(dir: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const entry of await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isDirectory() || entry.name.startsWith("write.lock")) continue;
    const path = join(entry.parentPath, entry.name);
    found[relative(dir, path)] = await Bun.file(path).text();
  }
  return found;
}

interface Journal {
  readonly formatVersion: number;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly content: string | null;
  }>;
}

const journalOf = (dir: string): Journal =>
  JSON.parse(readFileSync(journalPath(dir), "utf8"));

function expectFinished(dir: string, { files }: Journal) {
  expect(existsSync(journalPath(dir))).toBe(false);
  for (const { path, content } of files) {
    const full = join(dir, path);
    expect([
      path,
      existsSync(full) ? readFileSync(full, "utf8") : null,
    ]).toEqual([path, content]);
  }
}

const bodiesOf = async (dir: string) => {
  const out = await cli(
    dir,
    "page",
    "list",
    "--initiative",
    "a",
    "--format",
    "json",
    "--verbose",
  );
  const pages = JSON.parse(out) as readonly { slug: string; body: string }[];
  return Object.fromEntries(
    pages
      .filter((p) => ["one", "two", "three", "gone"].includes(p.slug))
      .map((p) => [p.slug, p.body]),
  );
};

const NEW = { one: "New.", two: "New.", three: "New." };

/** How many files the change replaces or deletes. */
async function replacementsOf(action: string): Promise<number> {
  const result = await run(action, await workspace());
  expect([result.code, result.err]).toEqual([0, ""]);
  return result.replaced.length;
}

describe("a killed process", () => {
  test("leaves a change that the next command finishes, after each replacement", async () => {
    const count = await replacementsOf("save");
    // Three pages, a deletion, and what drifted.
    expect(count).toBe(5);
    for (let stop = 0; stop <= count; stop++) {
      const dir = await workspace();
      expect((await run("save", dir, stop)).signal).toBe("SIGKILL");
      const journal = journalOf(dir);
      expect(journal.formatVersion).toBe(1);

      expect(await bodiesOf(dir)).toEqual(NEW);
      expectFinished(dir, journal);
    }
  }, 60_000);

  test("while it writes the change down leaves the workspace as before", async () => {
    const dir = await workspace();
    const before = await contentOf(dir);
    expect((await run("save", dir, "journal")).signal).toBe("SIGKILL");
    expect(existsSync(journalPath(dir))).toBe(false);

    await run("repair", dir);
    await open(dir).service.runExclusive(async () => {});
    expect(await contentOf(dir)).toEqual(before);
  }, 30_000);

  test("can be killed again during the repair, and two programs repair it once", async () => {
    const dir = await workspace();
    await run("save", dir, 1);
    const journal = journalOf(dir);
    expect((await run("repair", dir, 2)).signal).toBe("SIGKILL");
    expect(existsSync(journalPath(dir))).toBe(true);

    const both = await Promise.all([run("repair", dir), run("repair", dir)]);
    expect(both.map((r) => [r.code, r.err])).toEqual([
      [0, ""],
      [0, ""],
    ]);
    // One replacement before the first crash, and two during the repair before the second one.
    expect(both.map((r) => r.replaced.length).sort()).toEqual([0, 2]);
    expectFinished(dir, journal);
  }, 30_000);

  test("is repaired by a web app that keeps running", async () => {
    const dir = await workspace();
    const { service, events } = open(dir);
    const web = await startAtelierServer({
      service,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
      extensions: [],
    });
    try {
      const snapshot = async () => {
        const response = await fetch(
          `http://localhost:${web.server.port}/api/initiatives/a`,
        );
        expect(response.status).toBe(200);
        const { pages } = (await response.json()) as {
          pages: readonly { slug: string; body: string }[];
        };
        return pages.find((p) => p.slug === "three")?.body;
      };
      expect(await snapshot()).toBe("Old.");
      await run("save", dir, 1);
      const journal = journalOf(dir);
      expect(await snapshot()).toBe("New.");
      expectFinished(dir, journal);
    } finally {
      await web.close();
    }
  }, 30_000);

  test("while it deletes an initiative leaves none of it, and keeps the keys to remove", async () => {
    const count = await replacementsOf("delete-initiative");
    expect(count).toBeGreaterThan(5);
    for (let stop = 0; stop <= count; stop++) {
      const dir = await workspace();
      const found = await open(dir).repo.findInitiative("a");
      expect((await run("delete-initiative", dir, stop)).signal).toBe(
        "SIGKILL",
      );
      const journal = journalOf(dir);

      const listed = await cli(dir, "initiative", "list", "--format", "json");
      expect(listed).not.toContain('"id": "a"');
      expectFinished(dir, journal);
      expect(existsSync(join(dir, "initiatives", "a"))).toBe(false);
      expect(await open(dir).service.listKeysOfDeleted()).toEqual({
        [found?.localName ?? ""]: ["a/key"],
      });
    }
  }, 120_000);
});

/** Notes each call, with paths in the workspace. */
function recording(dir: string) {
  const calls: string[] = [];
  const short = (path: string) =>
    (relative(dir, path) || ".").replace(/\.[0-9a-f-]{36}\.tmp$/, ".tmp");
  const disk: Disk = {
    rename: async (from, to) => {
      calls.push(`rename ${short(to)}`);
      await DISK.rename(from, to);
    },
    unlink: async (path) => {
      calls.push(`unlink ${short(path)}`);
      await DISK.unlink(path);
    },
    fsync: async (path) => {
      calls.push(`fsync ${short(path)}`);
      await DISK.fsync(path);
    },
  };
  return { calls, disk };
}

describe("the disk", () => {
  test("gets a change of one file without a second file", async () => {
    const dir = await workspace();
    const { calls, disk } = recording(dir);
    // Also a relative path of the workspace has to reach its folders.
    await open(relative(process.cwd(), dir), disk).service.openInitiative("a");
    const state = join(".local", "state.json");
    expect(calls).toEqual([
      `fsync ${state}.tmp`,
      `rename ${state}`,
      "fsync .local",
      "fsync .",
    ]);
  });

  test("has the change before the first replacement, and the files before it is deleted", async () => {
    const dir = await workspace();
    const { calls, disk } = recording(dir);
    const { service } = open(dir, disk);
    await service.inInitiative("a", () =>
      service.runExclusive(async () => {
        await service.upsertPage(page("one", "New."));
        await service.deletePage("gone");
      }),
    );
    const at = (call: string) => {
      const found = calls.indexOf(call);
      expect([call, found >= 0]).toEqual([call, true]);
      return found;
    };
    const journal = join(".local", "unfinished-change.json");
    const pages = join("initiatives", "a", "pages");
    const one = join(pages, "one.md");
    const prepared = [
      at(`fsync ${journal}.tmp`),
      at(`rename ${journal}`),
      at("fsync .local"),
    ];
    const replaced = [
      at(`fsync ${one}.unfinished.tmp`),
      at(`rename ${one}`),
      at(`unlink ${join(pages, "gone.md")}`),
    ];
    const finished = calls.lastIndexOf(`unlink ${journal}`);
    expect(Math.max(...prepared)).toBeLessThan(Math.min(...replaced));
    expect(replaced).toEqual([...replaced].sort((a, b) => a - b));
    const folders = [
      at(`fsync ${pages}`),
      at(`fsync ${join("initiatives", "a")}`),
      at(`rename ${join(".local", "generation")}`),
    ];
    expect(Math.max(...replaced)).toBeLessThan(Math.min(...folders));
    expect(Math.max(...folders)).toBeLessThan(finished);
    expect(calls.slice(finished + 1)).toEqual(["fsync .local"]);
  });

  test("that fails before the change is written down leaves nothing saved", async () => {
    const dir = await workspace();
    const before = await contentOf(dir);
    const { service } = open(dir, {
      ...DISK,
      fsync: async (path) => {
        if (basename(path).startsWith("unfinished-change")) {
          throw new Error("EIO: i/o error");
        }
        await DISK.fsync(path);
      },
    });
    await expect(
      service.inInitiative("a", () => service.upsertPage(page("one", "New."))),
    ).rejects.toThrow("i/o error");
    expect(await contentOf(dir)).toEqual(before);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "that fails after the first replacement keeps the change, and nobody reads a part of it",
    async () => {
      const dir = await workspace();
      const found = await open(dir).repo.findInitiative("a");
      // The page is replaced first, and then what drifted, which is in this folder.
      const local = join(dir, ".local", "initiatives", found?.localName ?? "");
      const onePage = join(dir, "initiatives", "a", "pages", "one.md");
      const { service } = open(dir);
      const inA = <T>(fn: () => Promise<T>) => service.inInitiative("a", fn);
      // Its content can be written, but then the folder does not let it get its name.
      await Bun.write(join(local, "dependencies.json.unfinished.tmp"), "");
      await chmod(local, 0o500);
      try {
        const saving = inA(() => service.upsertPage(page("one", "New.")));
        await expect(saving).rejects.toThrow("needs recovery");
        expect(await Bun.file(onePage).text()).toContain("New.");
        const journal = journalOf(dir);

        await expect(
          open(dir).service.inInitiative("a", () =>
            open(dir).service.getSnapshot(),
          ),
        ).rejects.toThrow("needs recovery");
        await expect(
          inA(() => service.upsertPage(page("two", "New."))),
        ).rejects.toThrow("needs recovery");
        expect(journalOf(dir)).toEqual(journal);

        await chmod(local, 0o700);
        expect((await inA(() => service.getPage("one")))?.body).toBe("New.");
        expectFinished(dir, journal);
      } finally {
        await chmod(local, 0o700).catch(() => {});
      }
    },
  );

  test("keeps a change whose file somebody changed, and replaces nothing", async () => {
    const dir = await workspace();
    await run("save", dir, 0);
    const edited = join(dir, "initiatives", "a", "pages", "two.md");
    await Bun.write(edited, "Edited by hand.");
    const before = await contentOf(dir);

    await expect(open(dir).service.checkVersions()).rejects.toThrow(
      "initiatives/a/pages/two.md was changed",
    );
    expect(await contentOf(dir)).toEqual(before);
  }, 30_000);

  test("is not reached by a path that leads out of the workspace", async () => {
    const dir = await workspace();
    await run("save", dir, 0);
    const journal = journalOf(dir);
    await Bun.write(
      journalPath(dir),
      JSON.stringify({
        ...journal,
        files: [{ path: "../outside", content: "x", before: null }],
      }),
    );
    await expect(open(dir).service.checkVersions()).rejects.toThrow(
      "leads out of the workspace",
    );
    expect(existsSync(join(dirname(dir), "outside"))).toBe(false);
  }, 30_000);
});

describe("a reader", () => {
  const SLUGS = ["one", "two", "three"];

  const read = async (dir: string) => {
    const { service } = open(dir);
    const snapshot = await service.inInitiative("a", () =>
      service.getSnapshot(),
    );
    return snapshot.pages
      .filter((p) => SLUGS.includes(p.slug))
      .map((p) => p.body);
  };

  test("of snapshots never sees a part of a change while changes are saved", async () => {
    const dir = await workspace();
    const { repo, service } = open(dir);
    await repo.runInInitiative("a", () =>
      repo.runExclusive(async () => {
        for (let i = 0; i < MANY; i++) {
          await repo.savePage(manyPage(i, "Round 0."));
        }
      }),
    );
    let saving = true;
    const writes = run("save-often", dir, 80).finally(() => {
      saving = false;
    });
    const seen = new Set<string>();
    while (saving) {
      const { pages } = await service.inInitiative("a", () =>
        service.getSnapshot(),
      );
      const bodies = new Set(
        pages.filter((p) => p.slug.startsWith("many-")).map((p) => p.body),
      );
      expect([...bodies]).toHaveLength(1);
      seen.add([...bodies][0] ?? "");
    }
    expect((await writes).err).toBe("");
    expect(seen.size).toBeGreaterThan(3);
  }, 60_000);

  test("waits for a change that begins while it reads and is not finished at its end", async () => {
    const dir = await workspace();
    const replaced = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    let count = 0;
    const writer = open(dir, {
      ...DISK,
      rename: async (from, to) => {
        await DISK.rename(from, to);
        if (to.endsWith(".md") && ++count === 1) {
          replaced.resolve();
          await goOn.promise;
        }
      },
    }).service;
    const { repo } = open(dir);
    const bodyOf = async (slug: string) =>
      (await repo.listPages()).find((p) => p.slug === slug)?.body;
    let attempts = 0;
    let write: Promise<unknown> = Promise.resolve();
    const reading = repo.runInInitiative("a", () =>
      repo.readTogether(async () => {
        attempts += 1;
        const one = await bodyOf("one");
        if (attempts === 1) {
          write = writer.inInitiative("a", () =>
            writer.runExclusive(async () => {
              for (const slug of SLUGS) {
                await writer.upsertPage(page(slug, "New."));
              }
            }),
          );
          // The first page is replaced, and the writer stops before it changes the number.
          await replaced.promise;
          setTimeout(goOn.resolve, 200);
        }
        return [one, await bodyOf("two")];
      }),
    );
    expect(await reading).toEqual(["New.", "New."]);
    expect(attempts).toBe(2);
    await write;
  });

  test("of the file that a change left takes the lock before it reads", async () => {
    const dir = await workspace();
    await run("save", dir, 1);
    expect(await read(dir)).toEqual(["New.", "New.", "New."]);
    expect(existsSync(journalPath(dir))).toBe(false);
    expect(await stat(join(dir, ".local", "generation"))).toBeDefined();
  }, 30_000);
});

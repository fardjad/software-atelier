/** A change of several files is finished after a crash, and no reader sees only a part of it. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { Disk } from "../src/infrastructure/adapters/persistence/disk.ts";
import { journalPath } from "../src/infrastructure/adapters/persistence/unfinished-change.ts";
import { buildStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import {
  endingDisk,
  type StopAt,
  savePages,
} from "./support/interrupted-change.ts";
import { asSam } from "./support/signed-in.ts";
import { startWebAppOfSam } from "./support/web-app.ts";
import {
  diskOf,
  newWorkspace,
  repositoryOf,
  savedFile,
  savedFiles,
} from "./support/workspace.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

/** Another program that uses the workspace. */
function open(dir: string, disk: Disk = diskOf(dir)) {
  const repo = repositoryOf(dir, undefined, disk);
  const events = new InMemoryEventBus();
  const useCases = asSam(dir, createTestUseCases(repo, events));
  return { repo, events, useCases };
}

const page = (slug: string, body: string) => ({
  slug,
  phase: "discuss",
  title: slug,
  summary: "",
  body,
});

/** The initiative "a" has four pages and a saved key. "other" is open. */
async function workspace(dir = newWorkspace()): Promise<string> {
  const { useCases, repo } = open(dir);
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const slug of ["one", "two", "three", "gone"]) {
    await useCases.savePage.upsertPage(page(slug, "Old."));
  }
  const found = await repo.findInitiative("a");
  await useCases.manageModelKeys.changeSavedKeys(found?.localName ?? "", {
    add: ["a/key"],
  });
  await useCases.manageInitiatives.createInitiative({ title: "Other" });
  return dir;
}

/** The same with real files, for other programs that use them. */
async function workspaceOnDisk(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "atelier-crash-"));
  dirs.push(dir);
  return workspace(dir);
}

type Change = (useCases: UseCases) => Promise<unknown>;

/** Runs a change, and returns which files it replaced. */
async function run(change: Change, dir: string, at?: StopAt) {
  const replaced: string[] = [];
  let hasEnded = false;
  const ended = () => new Error("The program has ended.");
  const ending = endingDisk(diskOf(dir), dir, at, {
    end: () => {
      hasEnded = true;
      throw ended();
    },
    replaced: (path) => replaced.push(path),
  });
  // Nothing that the program still tries after its end reaches the disk.
  const disk = Object.fromEntries(
    Object.entries(ending).map(([name, call]) => [
      name,
      (...args: unknown[]) => {
        if (hasEnded) throw ended();
        return (call as (...args: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as Disk;
  await change(
    createTestUseCases(
      repositoryOf(dir, undefined, disk),
      new InMemoryEventBus(),
    ),
  ).catch((err) => {
    if (!hasEnded) throw err;
  });
  expect(hasEnded).toBe(at !== undefined);
  return replaced;
}

/** Every file with its content, apart from the lock. */
async function contentOf(dir: string): Promise<Record<string, string>> {
  const paths = (await savedFiles(dir)).filter(
    (path) => !basename(path).startsWith("write.lock"),
  );
  return Object.fromEntries(
    await Promise.all(
      paths.map(
        async (path) => [path, await savedFile(dir, path).text()] as const,
      ),
    ),
  );
}

interface Journal {
  readonly formatVersion: number;
  readonly files: ReadonlyArray<{
    readonly path: string;
    readonly content: string | null;
  }>;
}

const hasJournal = (dir: string) => diskOf(dir).kind(journalPath(dir)) !== null;
const journalText = (dir: string) => diskOf(dir).read(journalPath(dir));
const journalOf = async (dir: string): Promise<Journal> =>
  JSON.parse(await journalText(dir));

async function expectFinished(dir: string, { files }: Journal) {
  expect(hasJournal(dir)).toBe(false);
  const content = await contentOf(dir);
  for (const file of files) {
    expect([file.path, content[file.path] ?? null]).toEqual([
      file.path,
      file.content,
    ]);
  }
}

/** What the next program reads. */
const bodiesOf = async (dir: string) => {
  const { useCases } = open(dir);
  const { pages } = await useCases.contentChanges.inInitiative("a", () =>
    useCases.readSnapshot.getSnapshot(),
  );
  return Object.fromEntries(
    pages
      .filter((p) => ["one", "two", "three", "gone"].includes(p.slug))
      .map((p) => [p.slug, p.body]),
  );
};

const NEW = { one: "New.", two: "New.", three: "New." };

const incorporate: Change = (useCases) =>
  useCases.contentChanges.inInitiative("a", async () => {
    const decision = await useCases.readContent.getRecord("decisions", "dec-a");
    const one = await useCases.readContent.getPage("one");
    await useCases.runOperation.runOperation("incorporate-decision", {
      decision: "dec-a",
      revision: decision?.revision,
      pages: [{ slug: "one", revision: one?.revision, body: "New." }],
    });
  });
const deleteInitiative: Change = (useCases) =>
  useCases.manageInitiatives.deleteInitiative("a");

describe("a program that crashes", () => {
  test("sets aside an interrupted change when Git supplies different content", async () => {
    const dir = await workspaceOnDisk();
    const git = (...args: readonly string[]) => {
      const result = Bun.spawnSync(
        [
          "git",
          "-c",
          "user.name=Atelier test",
          "-c",
          "user.email=atelier@example.invalid",
          ...args,
        ],
        { cwd: dir },
      );
      expect(result.exitCode).toBe(0);
    };
    const two = "initiatives/a/pages/two.md";
    git("init", "-q", "-b", "before");
    git("add", "--", two);
    git("commit", "-qm", "Before");
    git("switch", "-q", "-c", "other");
    await Bun.write(
      join(dir, two),
      (await Bun.file(join(dir, two)).text()).replace("Old.", "From Git."),
    );
    git("commit", "-qam", "Change a page");
    git("switch", "-q", "before");
    await run(savePages, dir, 1);
    const original = await journalText(dir);
    git("switch", "-q", "other");

    expect(await bodiesOf(dir)).toMatchObject({
      one: "New.",
      two: "From Git.",
      three: "Old.",
    });
    const archive = join(dir, ".local", "unfinished");
    const [saved] = await diskOf(dir).list(archive);
    if (!saved) throw new Error("Missing saved change");
    expect(await Bun.file(join(archive, saved)).text()).toBe(original);
    expect(hasJournal(dir)).toBe(false);
    const { useCases } = open(dir);
    const report = await useCases.validate.validateInitiative();
    const warning = report.issues.find(
      ({ code }) => code === "unfinished-change",
    );
    if (!warning) throw new Error("Missing recovery warning");
    expect(warning.severity).toBe("warning");
    expect(warning.message).toContain(
      "Already saved: initiatives/a/pages/one.md",
    );
    expect(warning.message).toContain(
      "Changed since preparation: initiatives/a/pages/two.md",
    );
    expect(warning.message).toContain("initiatives/a/pages/three.md");
    expect(
      (await useCases.readSnapshot.getSnapshot()).validation.issues,
    ).toContainEqual(warning);
    const site = await buildStaticSite({ useCases, workspaceDir: dir });
    expect(site["index.html"]).not.toContain("unfinished-change");
    await useCases.contentChanges.inInitiative("a", () =>
      useCases.savePage.upsertPage(page("four", "Another change.")),
    );
    await rm(join(archive, saved));
    expect(
      (await useCases.validate.validateInitiative()).issues.some(
        ({ code }) => code === "unfinished-change",
      ),
    ).toBe(false);
  });

  test("preserves an unknown journal separately and keeps the first saved change", async () => {
    const dir = await workspace();
    await run(savePages, dir, 0);
    const deletedPath = join(dir, "initiatives", "a", "pages", "two.md");
    await diskOf(dir).unlink(deletedPath);
    await bodiesOf(dir);
    const next = '{"formatVersion":500,"content":"Unfamiliar journal"}';
    await diskOf(dir).write(journalPath(dir), next);
    await bodiesOf(dir);
    const archive = join(dir, ".local", "unfinished");
    const names = await diskOf(dir).list(archive);
    expect(names).toHaveLength(2);
    expect(
      await Promise.all(
        names.map((name) => diskOf(dir).read(join(archive, name))),
      ),
    ).toContain(next);
    expect(diskOf(dir).kind(deletedPath)).toBeNull();
    const warnings = (
      await open(dir).useCases.validate.validateInitiative()
    ).issues.filter(({ code }) => code === "unfinished-change");
    expect(warnings).toHaveLength(2);
    expect(
      warnings.some(({ message }) => message.includes("format it cannot read")),
    ).toBe(true);
  });

  test("leaves a change that the next one finishes, after each replacement", async () => {
    const { length: count } = await run(savePages, await workspace());
    // Three pages, a deletion, and what drifted.
    expect(count).toBe(5);
    for (let stop = 0; stop <= count; stop++) {
      const dir = await workspace();
      await run(savePages, dir, stop);
      const journal = await journalOf(dir);
      expect(journal.formatVersion).toBe(1);

      expect(await bodiesOf(dir)).toEqual(NEW);
      await expectFinished(dir, journal);
    }
  });

  test("keeps what a task remembers about pages together with the pages", async () => {
    const prepare = async () => {
      const dir = await workspace();
      const { useCases } = open(dir);
      await useCases.contentChanges.inInitiative("a", async () => {
        await useCases.saveRecord.upsertRecord(
          "decisions",
          {
            title: "Expiry",
            verdict: "Expires after 15 minutes.",
            status: "accepted",
            approval: { kind: "quote", quote: "Fine" },
          },
          "dec-a",
        );
        await useCases.runOperation.runOperation("request-decision-task", {
          decision: "dec-a",
        });
      });
      return dir;
    };
    const whole = await run(incorporate, await prepare());
    for (let stop = 1; stop <= whole.length; stop++) {
      const dir = await prepare();
      await run(incorporate, dir, stop);
      const journal = await journalOf(dir);

      expect((await bodiesOf(dir)).one).toBe("New.");
      await expectFinished(dir, journal);
      const { useCases } = open(dir);
      const { signals } = await useCases.contentChanges.inInitiative("a", () =>
        useCases.readSnapshot.getSnapshot(),
      );
      expect(signals.flatMap((s) => s.tasks).map((t) => t.changed)).toEqual([
        ["page:one"],
      ]);
    }
    // The page, the task, and what drifted.
    expect(whole.length).toBeGreaterThan(1);
  });

  test("while it writes the change down leaves the workspace as before", async () => {
    const dir = await workspace();
    const before = await contentOf(dir);
    await run(savePages, dir, "journal");
    expect(hasJournal(dir)).toBe(false);

    await open(dir).useCases.store.runExclusive(async () => {});
    expect(await contentOf(dir)).toEqual(before);
  });

  test("can be killed again during the repair, and two programs repair it once", async () => {
    const dir = await workspaceOnDisk();
    // In real processes, where only the system releases the lock of one that is killed.
    const start = async (action: "save" | "repair", at = "") => {
      const child = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "support/change-process.ts"),
          ...[action, dir, at],
        ],
        { stdout: "pipe", stderr: "inherit" },
      );
      const out = await new Response(child.stdout).text();
      await child.exited;
      return {
        ended: child.signalCode ?? child.exitCode,
        replaced: out.split("\n").filter(Boolean).length,
      };
    };
    expect((await start("save", "1")).ended).toBe("SIGKILL");
    const journal = await journalOf(dir);
    expect((await start("repair", "2")).ended).toBe("SIGKILL");
    expect(hasJournal(dir)).toBe(true);

    const both = await Promise.all([start("repair"), start("repair")]);
    expect(both.map((r) => r.ended)).toEqual([0, 0]);
    // One replacement before the first crash, and two during the repair before the second one.
    expect(both.map((r) => r.replaced).sort()).toEqual([0, 2]);
    await expectFinished(dir, journal);
  });

  test("is repaired by a web app that keeps running", async () => {
    const dir = await workspace();
    const { useCases, events } = open(dir);
    const web = await startWebAppOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
      extensions: [],
    });
    try {
      const snapshot = async () => {
        const response = await web.fetch(
          `http://localhost:${web.server.port}/api/initiatives/a`,
        );
        expect(response.status).toBe(200);
        const { pages } = (await response.json()) as {
          pages: readonly { slug: string; body: string }[];
        };
        return pages.find((p) => p.slug === "three")?.body;
      };
      expect(await snapshot()).toBe("Old.");
      await run(savePages, dir, 1);
      const journal = await journalOf(dir);
      expect(await snapshot()).toBe("New.");
      await expectFinished(dir, journal);
    } finally {
      await web.close();
    }
  });

  test("while it deletes an initiative leaves none of it, and keeps the keys to remove", async () => {
    const { length: count } = await run(deleteInitiative, await workspace());
    expect(count).toBeGreaterThan(5);
    for (let stop = 0; stop <= count; stop++) {
      const dir = await workspace();
      const found = await open(dir).repo.findInitiative("a");
      await run(deleteInitiative, dir, stop);
      const journal = await journalOf(dir);

      const initiatives =
        await open(dir).useCases.manageInitiatives.listInitiatives();
      expect(initiatives.map((i) => i.id)).toEqual(["other"]);
      await expectFinished(dir, journal);
      expect(diskOf(dir).kind(join(dir, "initiatives", "a"))).toBeNull();
      expect(
        await open(dir).useCases.manageModelKeys.listKeysOfDeleted(),
      ).toEqual({
        [found?.localName ?? ""]: ["a/key"],
      });
    }
  });
});

/** Notes each call, with paths in the workspace. */
function recording(dir: string) {
  const calls: string[] = [];
  const short = (path: string) =>
    (relative(dir, path) || ".").replace(/\.[0-9a-f-]{36}\.tmp$/, ".tmp");
  const real = diskOf(dir);
  const disk: Disk = {
    ...real,
    rename: async (from, to) => {
      calls.push(`rename ${short(to)}`);
      await real.rename(from, to);
    },
    unlink: async (path) => {
      calls.push(`unlink ${short(path)}`);
      await real.unlink(path);
    },
    fsync: async (path) => {
      calls.push(`fsync ${short(path)}`);
      await real.fsync(path);
    },
  };
  return { calls, disk };
}

describe("the disk", () => {
  test("gets a change of one file without a second file", async () => {
    const dir = await workspaceOnDisk();
    const { calls, disk } = recording(dir);
    // Also a relative path of the workspace has to reach its folders.
    await open(
      relative(process.cwd(), dir),
      disk,
    ).useCases.manageInitiatives.openInitiative("a");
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
    const { useCases } = open(dir, disk);
    await useCases.contentChanges.inInitiative("a", () =>
      useCases.store.runExclusive(async () => {
        await useCases.savePage.upsertPage(page("one", "New."));
        await useCases.savePage.deletePage("gone");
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
    const disk = diskOf(dir);
    const { useCases } = open(dir, {
      ...disk,
      fsync: async (path) => {
        if (basename(path).startsWith("unfinished-change")) {
          throw new Error("EIO: i/o error");
        }
        await disk.fsync(path);
      },
    });
    await expect(
      useCases.contentChanges.inInitiative("a", () =>
        useCases.savePage.upsertPage(page("one", "New.")),
      ),
    ).rejects.toThrow("i/o error");
    expect(await contentOf(dir)).toEqual(before);
  });

  test("that fails after the first replacement keeps the change, and nobody reads a part of it", async () => {
    const dir = await workspace();
    const disk = diskOf(dir);
    let isFull = true;
    // The page is replaced first, and then what drifted.
    const failing: Disk = {
      ...disk,
      rename: async (from, to) => {
        if (isFull && basename(to) === "dependencies.json") {
          throw new Error("ENOSPC: no space left on device");
        }
        await disk.rename(from, to);
      },
    };
    const { useCases } = open(dir, failing);
    const inA = <T>(fn: () => Promise<T>) =>
      useCases.contentChanges.inInitiative("a", fn);
    const saving = inA(() => useCases.savePage.upsertPage(page("one", "New.")));
    await expect(saving).rejects.toThrow("needs recovery");
    expect(
      await savedFile(dir, "initiatives", "a", "pages", "one.md").text(),
    ).toContain("New.");
    const journal = await journalOf(dir);

    const other = open(dir, failing).useCases;
    await expect(
      other.contentChanges.inInitiative("a", () =>
        other.readSnapshot.getSnapshot(),
      ),
    ).rejects.toThrow("needs recovery");
    await expect(
      inA(() => useCases.savePage.upsertPage(page("two", "New."))),
    ).rejects.toThrow("needs recovery");
    expect(await journalOf(dir)).toEqual(journal);

    isFull = false;
    expect((await inA(() => useCases.readContent.getPage("one")))?.body).toBe(
      "New.",
    );
    await expectFinished(dir, journal);
  });

  test("keeps a change whose file somebody changed, and replaces nothing", async () => {
    const dir = await workspace();
    await run(savePages, dir, 0);
    const edited = join(dir, "initiatives", "a", "pages", "two.md");
    await diskOf(dir).write(edited, "Edited by hand.");
    const workspaceFiles = async () =>
      Object.fromEntries(
        Object.entries(await contentOf(dir)).filter(
          ([name]) => !name.startsWith(".local"),
        ),
      );
    const before = await workspaceFiles();
    const original = await journalText(dir);
    await open(dir).useCases.checkVersions.checkVersions();
    const archive = join(dir, ".local", "unfinished");
    const [saved] = await diskOf(dir).list(archive);
    expect(saved).toBeDefined();
    expect(await diskOf(dir).read(join(archive, saved ?? ""))).toBe(original);
    expect(await workspaceFiles()).toEqual(before);
  });

  test("is not reached by a path that leads out of the workspace", async () => {
    const dir = await workspace();
    await run(savePages, dir, 0);
    const journal = await journalOf(dir);
    await diskOf(dir).write(
      journalPath(dir),
      JSON.stringify({
        ...journal,
        files: [{ path: "../outside", content: "x", before: null }],
      }),
    );
    await expect(
      open(dir).useCases.checkVersions.checkVersions(),
    ).rejects.toThrow("leads out of the workspace");
    expect(diskOf(dir).kind(join(dirname(dir), "outside"))).toBeNull();
  });
});

describe("a reader", () => {
  const SLUGS = ["one", "two", "three"];

  test("of a snapshot reads again if a whole change was saved meanwhile", async () => {
    const dir = await workspace();
    const disk = diskOf(dir);
    const first = Promise.withResolvers<void>();
    let isSaved = false;
    // The change comes after the first page was read, and before the second one is.
    const { useCases } = open(dir, {
      ...disk,
      read: async (path) => {
        if (basename(path) === "two.md" && !isSaved) {
          await first.promise;
          isSaved = true;
          await savePages(open(dir).useCases);
        }
        const text = await disk.read(path);
        if (basename(path) === "one.md") first.resolve();
        return text;
      },
    });
    const { pages } = await useCases.contentChanges.inInitiative("a", () =>
      useCases.readSnapshot.getSnapshot(),
    );
    expect(
      pages.filter((p) => SLUGS.includes(p.slug)).map((p) => p.body),
    ).toEqual(["New.", "New.", "New."]);
    expect(isSaved).toBe(true);
  });

  test("waits for a change that begins while it reads and is not finished at its end", async () => {
    const dir = await workspace();
    const replaced = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    let count = 0;
    const disk = diskOf(dir);
    const writer = open(dir, {
      ...disk,
      rename: async (from, to) => {
        await disk.rename(from, to);
        if (to.endsWith(".md") && ++count === 1) {
          replaced.resolve();
          await goOn.promise;
        }
      },
    }).useCases;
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
          write = writer.contentChanges.inInitiative("a", () =>
            writer.store.runExclusive(async () => {
              for (const slug of SLUGS) {
                await writer.savePage.upsertPage(page(slug, "New."));
              }
            }),
          );
          // The first page is replaced, and the writer stops before it changes the number.
          await replaced.promise;
          setTimeout(goOn.resolve, 20);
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
    await run(savePages, dir, 1);
    expect(await bodiesOf(dir)).toEqual(NEW);
    expect(hasJournal(dir)).toBe(false);
  });
});

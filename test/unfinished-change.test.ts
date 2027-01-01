/** A change of several files is finished after a crash, and no reader sees only a part of it. */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chmod, cp, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  DISK,
  type Disk,
  journalPath,
} from "../src/infrastructure/adapters/persistence/unfinished-change.ts";
import { buildStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { testProgram } from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { MANY, manyPage } from "./support/many-pages.ts";
import { asSam } from "./support/signed-in.ts";
import {
  closeWebApps,
  startWebAppOfSam,
  webAppFor,
} from "./support/web-app.ts";

const ROOT = join(import.meta.dir, "..");
const dirs: string[] = [];
afterEach(async () => {
  await closeWebApps();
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

const temporary = async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-crash-"));
  dirs.push(dir);
  return dir;
};

/** The initiative "a" has four pages and a saved key. "other" is open. */
let template: string | undefined;
afterAll(async () => {
  if (template) {
    await rm(template, { recursive: true, force: true });
    template = undefined;
  }
});
async function workspace(): Promise<string> {
  if (!template) {
    template = await mkdtemp(join(tmpdir(), "atelier-template-"));
    const { useCases, repo } = open(template);
    await useCases.manageInitiatives.createInitiative({ title: "A" });
    for (const slug of ["one", "two", "three", "gone"]) {
      await useCases.savePage.upsertPage(page(slug, "Old."));
    }
    const found = await repo.findInitiative("a");
    await useCases.manageModelKeys.changeSavedKeys(found?.localName ?? "", {
      add: ["a/key"],
    });
    await useCases.manageInitiatives.createInitiative({ title: "Other" });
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
  spawn(["test/support/change-process.ts", action, dir, String(stop)]);

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const result = await spawn(testProgram(...args, "--workspace", dir));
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
  test("sets aside an interrupted change when Git supplies different content", async () => {
    const dir = await workspace();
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
    expect((await run("save", dir, 1)).signal).toBe("SIGKILL");
    const original = await Bun.file(journalPath(dir)).text();
    git("switch", "-q", "other");

    expect(await bodiesOf(dir)).toMatchObject({
      one: "New.",
      two: "From Git.",
      three: "Old.",
    });
    const archive = join(dir, ".local", "unfinished");
    const [saved] = await readdir(archive);
    if (!saved) throw new Error("Missing saved change");
    expect(await Bun.file(join(archive, saved)).text()).toBe(original);
    expect(existsSync(journalPath(dir))).toBe(false);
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
    const printed = JSON.parse(await cli(dir, "validate", "--format", "json"));
    expect(printed.issues).toContainEqual(warning);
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
    expect((await run("save", dir, 0)).signal).toBe("SIGKILL");
    const deletedPath = join(dir, "initiatives", "a", "pages", "two.md");
    await rm(deletedPath);
    await bodiesOf(dir);
    const next = '{"formatVersion":500,"content":"Unfamiliar journal"}';
    await Bun.write(journalPath(dir), next);
    await bodiesOf(dir);
    const archive = join(dir, ".local", "unfinished");
    const names = await readdir(archive);
    expect(names).toHaveLength(2);
    expect(
      await Promise.all(
        names.map((name) => Bun.file(join(archive, name)).text()),
      ),
    ).toContain(next);
    expect(existsSync(deletedPath)).toBe(false);
    const warnings = (
      await open(dir).useCases.validate.validateInitiative()
    ).issues.filter(({ code }) => code === "unfinished-change");
    expect(warnings).toHaveLength(2);
    expect(
      warnings.some(({ message }) => message.includes("format it cannot read")),
    ).toBe(true);
  });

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
    const whole = await run("incorporate", await prepare());
    expect([whole.code, whole.err]).toEqual([0, ""]);
    for (let stop = 1; stop <= whole.replaced.length; stop++) {
      const dir = await prepare();
      expect((await run("incorporate", dir, stop)).signal).toBe("SIGKILL");
      const journal = journalOf(dir);

      expect((await bodiesOf(dir)).one).toBe("New.");
      expectFinished(dir, journal);
      const { useCases } = open(dir);
      const { signals } = await useCases.contentChanges.inInitiative("a", () =>
        useCases.readSnapshot.getSnapshot(),
      );
      expect(signals.flatMap((s) => s.tasks).map((t) => t.changed)).toEqual([
        ["page:one"],
      ]);
    }
    // The page, the task, and what drifted.
    expect(whole.replaced.length).toBeGreaterThan(1);
  }, 60_000);

  test("while it writes the change down leaves the workspace as before", async () => {
    const dir = await workspace();
    const before = await contentOf(dir);
    expect((await run("save", dir, "journal")).signal).toBe("SIGKILL");
    expect(existsSync(journalPath(dir))).toBe(false);

    await run("repair", dir);
    await open(dir).useCases.store.runExclusive(async () => {});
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
      expect(
        await open(dir).useCases.manageModelKeys.listKeysOfDeleted(),
      ).toEqual({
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
    const { useCases } = open(dir, {
      ...DISK,
      fsync: async (path) => {
        if (basename(path).startsWith("unfinished-change")) {
          throw new Error("EIO: i/o error");
        }
        await DISK.fsync(path);
      },
    });
    await expect(
      useCases.contentChanges.inInitiative("a", () =>
        useCases.savePage.upsertPage(page("one", "New.")),
      ),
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
      const { useCases } = open(dir);
      const inA = <T>(fn: () => Promise<T>) =>
        useCases.contentChanges.inInitiative("a", fn);
      // Its content can be written, but then the folder does not let it get its name.
      await Bun.write(join(local, "dependencies.json.unfinished.tmp"), "");
      await chmod(local, 0o500);
      try {
        const saving = inA(() =>
          useCases.savePage.upsertPage(page("one", "New.")),
        );
        await expect(saving).rejects.toThrow("needs recovery");
        expect(await Bun.file(onePage).text()).toContain("New.");
        const journal = journalOf(dir);

        await expect(
          open(dir).useCases.contentChanges.inInitiative("a", () =>
            open(dir).useCases.readSnapshot.getSnapshot(),
          ),
        ).rejects.toThrow("needs recovery");
        await expect(
          inA(() => useCases.savePage.upsertPage(page("two", "New."))),
        ).rejects.toThrow("needs recovery");
        expect(journalOf(dir)).toEqual(journal);

        await chmod(local, 0o700);
        expect(
          (await inA(() => useCases.readContent.getPage("one")))?.body,
        ).toBe("New.");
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
    const workspaceFiles = async () =>
      Object.fromEntries(
        Object.entries(await contentOf(dir)).filter(
          ([name]) =>
            !name.startsWith(
              `.local${process.platform === "win32" ? "\\" : "/"}`,
            ),
        ),
      );
    const before = await workspaceFiles();
    const original = await Bun.file(journalPath(dir)).text();
    await open(dir).useCases.checkVersions.checkVersions();
    const archive = join(dir, ".local", "unfinished");
    const [saved] = await readdir(archive);
    expect(saved).toBeDefined();
    expect(await Bun.file(join(archive, saved ?? "")).text()).toBe(original);
    expect(await workspaceFiles()).toEqual(before);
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
    await expect(
      open(dir).useCases.checkVersions.checkVersions(),
    ).rejects.toThrow("leads out of the workspace");
    expect(existsSync(join(dirname(dir), "outside"))).toBe(false);
  }, 30_000);
});

describe("a reader", () => {
  const SLUGS = ["one", "two", "three"];

  const read = async (dir: string) => {
    const { useCases } = open(dir);
    const snapshot = await useCases.contentChanges.inInitiative("a", () =>
      useCases.readSnapshot.getSnapshot(),
    );
    return snapshot.pages
      .filter((p) => SLUGS.includes(p.slug))
      .map((p) => p.body);
  };

  test("of snapshots never sees a part of a change while changes are saved", async () => {
    const dir = await workspace();
    const { repo, useCases } = open(dir);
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
      const { pages } = await useCases.contentChanges.inInitiative("a", () =>
        useCases.readSnapshot.getSnapshot(),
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

/** What the storage needs from a disk, checked on a real one and on the one of the tests. */
import { afterAll, describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  DISK,
  replaceFile,
} from "../../src/infrastructure/adapters/persistence/disk.ts";
import { memoryDisk } from "../support/memory-disk.ts";

const real = await mkdtemp(join(tmpdir(), "atelier-disk-"));
afterAll(() => rm(real, { recursive: true, force: true }));

describe.each([
  ["real", DISK, real],
  ["memory", memoryDisk(), "/disk"],
] as const)("a %s disk", (_name, disk, root) => {
  let count = 0;
  const folder = async () => {
    const path = join(root, String(++count));
    await disk.makeFolder(join(path, "a", "b"));
    await disk.write(join(path, "a", "one.txt"), "one ü");
    return path;
  };
  const codeOf = (attempt: Promise<unknown>) =>
    attempt.then(
      () => "worked",
      (err: NodeJS.ErrnoException) => err.code,
    );

  test("reads, lists, and adds to what was written", async () => {
    const at = await folder();
    const one = join(at, "a", "one.txt");
    await disk.append(one, "!");
    await disk.append(join(at, "new.txt"), "new");
    expect(await disk.read(one)).toBe("one ü!");
    expect(new TextDecoder().decode(await disk.readBytes(one))).toBe("one ü!");
    expect((await disk.list(at)).sort()).toEqual(["a", "new.txt"]);
    expect((await disk.list(join(at, "a"))).sort()).toEqual(["b", "one.txt"]);
    expect(disk.readNow(one)).toBe("one ü!");
    expect(disk.listNow(at).sort()).toEqual(["a", "new.txt"]);
    expect([one, join(at, "a"), join(at, "x")].map(disk.kind)).toEqual([
      "file",
      "folder",
      null,
    ]);
    expect([one, join(at, "a")].map(disk.isFolder)).toEqual([false, true]);
    expect(await disk.read(relative(process.cwd(), one))).toBe("one ü!");
  });

  test("moves a file over another one, and a folder with what is in it", async () => {
    const at = await folder();
    await disk.write(join(at, "two.txt"), "two");
    await disk.rename(join(at, "two.txt"), join(at, "a", "one.txt"));
    await disk.rename(join(at, "a"), join(at, "c"));
    await disk.moveFile(join(at, "c", "one.txt"), join(at, "c", "three.txt"));
    expect(await disk.list(at)).toEqual(["c"]);
    expect(await disk.list(join(at, "c"))).not.toContain("one.txt");
    const parts = await Array.fromAsync(
      disk.readInParts(join(at, "c", "three.txt")),
    );
    expect(parts.join("")).toBe("two");
    expect(disk.isFolder(join(at, "c", "b"))).toBe(true);
  });

  test("has an answer right away for what loads code", async () => {
    const at = await disk.realPath(await folder());
    const one = join(at, "a", "one.txt");
    expect(disk.realPathNow(one)).toBe(one);
    expect(new TextDecoder().decode(disk.readBytesNow(one))).toBe("one ü");
    expect([one, join(at, "a"), join(at, "x")].map(disk.isFile)).toEqual([
      true,
      false,
      false,
    ]);
    const versions = [disk.versionNow(one)];
    for (const text of ["two", "six"]) {
      await disk.write(one, text);
      versions.push(disk.versionNow(one));
    }
    expect(new Set(versions).size).toBe(3);
    expect(disk.versionNow(join(at, "x"))).toBeNull();
  });

  test("finds what an import means", async () => {
    const at = await disk.realPath(await folder());
    const both = { require: "./old.cjs", default: "./new.js" };
    const files = {
      "app/package.json": {
        name: "app",
        exports: "./main.ts",
        imports: { "#own": "./lib/index.ts", "#old": "old" },
      },
      "app/main.ts": "",
      "app/view.tsx": "",
      "app/lib/index.ts": "",
      "node_modules/old/package.json": { main: "./src/start" },
      "node_modules/old/src/start.js": "",
      "node_modules/old/extra.js": "",
      "node_modules/plain/index.js": "",
      "node_modules/@team/both/package.json": { exports: both },
      "node_modules/@team/both/old.cjs": "",
      "node_modules/@team/both/new.js": "",
    };
    for (const [name, content] of Object.entries(files)) {
      await disk.makeFolder(dirname(join(at, name)));
      await disk.write(
        join(at, name),
        content === "" ? "" : JSON.stringify(content),
      );
    }
    const found = (specifier: string, how?: "import" | "require") =>
      relative(at, disk.findModule(join(at, "app"), specifier, how)).replaceAll(
        "\\",
        "/",
      );
    expect(
      [
        ...["./main.ts", "./view", "./lib", "#own", "#old", "app"],
        ...["old", "old/extra.js", "old/extra", "plain", "@team/both"],
      ].map((specifier) => [specifier, found(specifier)]),
    ).toEqual([
      ["./main.ts", "app/main.ts"],
      ["./view", "app/view.tsx"],
      ["./lib", "app/lib/index.ts"],
      ["#own", "app/lib/index.ts"],
      ["#old", "node_modules/old/src/start.js"],
      ["app", "app/main.ts"],
      ["old", "node_modules/old/src/start.js"],
      ["old/extra.js", "node_modules/old/extra.js"],
      ["old/extra", "node_modules/old/extra.js"],
      ["plain", "node_modules/plain/index.js"],
      ["@team/both", "node_modules/@team/both/new.js"],
    ]);
    expect(found("@team/both", "require")).toBe(
      "node_modules/@team/both/old.cjs",
    );
    for (const missing of ["./none", "none", "#none", "old/none"]) {
      expect(() => found(missing)).toThrow("Cannot find");
    }
  });

  test("says what changed in a folder inside of the watched one", async () => {
    const at = await folder();
    const heard = new Set<string | null>();
    let hear = () => {};
    const stop = disk.watch(
      at,
      (name) => {
        heard.add(name);
        hear();
      },
      { deep: true },
    );
    /** The system tells it some time later. On macOS, Bun misses a few changes, so make it again. */
    const hears = async (name: string, change: () => Promise<unknown>) => {
      while (!heard.has(name)) {
        const isHeard = new Promise<void>((resolve) => {
          hear = resolve;
        });
        await change();
        if (!heard.has(name)) await Promise.race([isHeard, Bun.sleep(2000)]);
      }
    };
    const inside = join(at, "a", "b");
    await hears(join("a", "b", "new.txt"), () =>
      disk.write(join(inside, "new.txt"), "new"),
    );
    await hears("a", async () => {
      await disk.makeFolder(inside);
      await disk.removeTree(join(at, "a"));
    });
    stop();
  });

  test("removes files, empty folders, and trees", async () => {
    const at = await folder();
    await disk.removeFolder(join(at, "a", "b"));
    expect(await disk.list(join(at, "a"))).toEqual(["one.txt"]);
    await disk.removeTree(join(at, "a"));
    await disk.removeTree(join(at, "a"));
    expect(await disk.list(at)).toEqual([]);
  });

  test("says why something does not work", async () => {
    const at = await folder();
    const [none, a] = [join(at, "none"), join(at, "a")];
    const codes = {
      read: await codeOf(disk.read(none)),
      readFolder: await codeOf(disk.readBytes(a)),
      list: await codeOf(disk.list(none)),
      listFile: await codeOf(disk.list(join(a, "one.txt"))),
      writeWithoutFolder: await codeOf(disk.write(join(none, "x"), "x")),
      rename: await codeOf(disk.rename(none, join(at, "x"))),
      unlink: await codeOf(disk.unlink(none)),
      removeFull: await codeOf(disk.removeFolder(a)),
      removeNone: await codeOf(disk.removeFolder(none)),
      fsync: await codeOf(disk.fsync(none)),
      fsyncFolder: await codeOf(disk.fsync(a)),
    };
    expect(codes).toEqual({
      read: "ENOENT",
      readFolder: "EISDIR",
      list: "ENOENT",
      listFile: "ENOTDIR",
      writeWithoutFolder: "ENOENT",
      rename: "ENOENT",
      unlink: "ENOENT",
      removeFull: "ENOTEMPTY",
      removeNone: "ENOENT",
      fsync: "ENOENT",
      fsyncFolder: "worked",
    });
  });

  test("says each time that a file was replaced", async () => {
    const at = await folder();
    const path = join(at, "new.json");
    expect(await disk.version(path)).toBeNull();
    const heard = Promise.withResolvers<void>();
    const stop = disk.watch(at, (name) => {
      if (name === "new.json") heard.resolve();
    });
    const versions = [];
    for (const text of ["one", "two", "two"]) {
      await replaceFile(disk, path, text);
      versions.push(await disk.version(path));
    }
    await heard.promise;
    stop();
    expect(new Set(versions).size).toBe(3);
    const age = Date.now() - ((await disk.changedAt(path)) ?? 0);
    expect(Math.abs(age)).toBeLessThan(60_000);
    expect(await disk.changedAt(join(at, "none"))).toBeNull();
    expect((await disk.list(at)).sort()).toEqual(["a", "new.json"]);
  });

  test("gives a lock to one at a time", async () => {
    const path = join(await folder(), "lock");
    const release = disk.tryLock(path);
    expect(release).not.toBeNull();
    expect(disk.tryLock(path)).toBeNull();
    release?.();
    const again = disk.tryLock(path);
    expect(again).not.toBeNull();
    again?.();
  });
});

test("a link leads to its folder, and is known as a link", async () => {
  const folder = join(await realpath(real), "linked");
  const link = join(real, "link");
  await DISK.makeFolder(folder);
  await symlink(folder, link, "junction");
  expect(await DISK.realPath(link)).toBe(folder);
  expect([DISK.kind(link), DISK.isFolder(link)]).toEqual(["link", true]);
  await DISK.write(join(folder, "file.txt"), "text");
  expect(await DISK.realPath(join(link, "file.txt"))).toBe(
    join(folder, "file.txt"),
  );
});

// Windows has no such rights for a file. There, the folder of the user keeps others out.
test.skipIf(process.platform === "win32")(
  "a file with secrets is only for its user, also if it replaces another one",
  async () => {
    const folder = join(real, "secret");
    const path = join(folder, "keys.json");
    await DISK.makeFolder(folder, 0o700);
    await DISK.write(path, "for all");
    await replaceFile(DISK, path, "for me");
    const moved = join(folder, "moved.log");
    await DISK.write(join(folder, "readable.log"), "for all");
    await DISK.moveFile(join(folder, "readable.log"), moved);
    const modes = [path, moved, folder].map((p) => statSync(p).mode & 0o777);
    expect(modes).toEqual([0o600, 0o600, 0o700]);
  },
);

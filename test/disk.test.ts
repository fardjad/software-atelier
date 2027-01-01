/** What the storage needs from a disk, checked on a real one and on the one of the tests. */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DISK } from "../src/infrastructure/adapters/persistence/disk.ts";
import { memoryDisk } from "./support/memory-disk.ts";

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
    expect([one, join(at, "a"), join(at, "x")].map(disk.kind)).toEqual([
      "file",
      "folder",
      null,
    ]);
    expect([one, join(at, "a")].map(disk.isFolder)).toEqual([false, true]);
  });

  test("moves a file over another one, and a folder with what is in it", async () => {
    const at = await folder();
    await disk.write(join(at, "two.txt"), "two");
    await disk.rename(join(at, "two.txt"), join(at, "a", "one.txt"));
    await disk.rename(join(at, "a"), join(at, "c"));
    expect(await disk.list(at)).toEqual(["c"]);
    expect(await disk.read(join(at, "c", "one.txt"))).toBe("two");
    expect(disk.isFolder(join(at, "c", "b"))).toBe(true);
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

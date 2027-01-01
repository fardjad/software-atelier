/**
 * Tests keep their files in memory, so they depend on no disk and leave nothing behind. They only
 * read the code of this repository and what is installed. `test/real/` uses a real disk.
 */
import { mock } from "bun:test";
import fs from "node:fs";
import promises from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repository = join(import.meta.dir, "..", "..");
const WRITES =
  /^(append|chmod|chown|copyFile|cp|createWrite|link|lutimes|mk|rename|rm|symlink|truncate|unlink|utimes|watch|write)/;
const READS =
  /^(access|createRead|exists|glob|lstat|open|read(dir|File|link)|realpath|stat)/;

const pathOf = (target: unknown): string | null => {
  if (target instanceof URL) return fileURLToPath(target);
  if (typeof target === "string") return resolve(target);
  const name = (target as { readonly name?: unknown } | null)?.name;
  return typeof name === "string" ? resolve(name) : null;
};

/** What is installed can be a link to somewhere else, so a folder above the repository has it. */
const isOfRepository = (path: string): boolean =>
  path === repository ||
  path.startsWith(repository + sep) ||
  path.includes(`${sep}node_modules${sep}`) ||
  repository.startsWith(path + sep) ||
  path.startsWith(dirname(process.execPath));

function check(name: string, target: unknown, writes: boolean): void {
  const path = pathOf(target);
  if (path === null || (!writes && isOfRepository(path))) return;
  throw new Error(
    `${name} on the real disk: ${path}. Tests keep files in memory, with \`testDisk\`. Or put the test in test/real/.`,
  );
}

/**
 * Pi looks for files of its user in many places, and takes no other disk for that. It finds
 * nothing outside of the repository, as on a new machine.
 */
const PI = `${sep}node_modules${sep}@earendil-works${sep}`;
const isAskedByPi = (): boolean => {
  const callers = new Error().stack?.split("\n").slice(1) ?? [];
  return (
    callers
      .find((c) => c.includes(sep) && !c.includes(import.meta.path))
      ?.includes(PI) ?? false
  );
};

function findNothing(name: string, path: unknown, options: unknown): unknown {
  if (name === "existsSync") return false;
  const { throwIfNoEntry } = (options ?? {}) as { throwIfNoEntry?: boolean };
  if (throwIfNoEntry === false) return undefined;
  throw Object.assign(new Error(`ENOENT: ${name} '${path}'`), {
    code: "ENOENT",
  });
}

type Functions = Record<string, unknown>;

const guarded = (module: Functions): Functions =>
  Object.fromEntries(
    Object.entries(module).map(([name, call]) => {
      const writes = WRITES.test(name);
      if (typeof call !== "function" || !(writes || READS.test(name))) {
        return [name, call];
      }
      const isOpen = name === "open" || name === "openSync";
      const guard = (...args: unknown[]) => {
        const path = pathOf(args[0]);
        const changes =
          writes || (isOpen && /[wa+]/.test(String(args[1] ?? "r")));
        if (!changes && path && !isOfRepository(path) && isAskedByPi()) {
          return findNothing(name, path, args[1]);
        }
        check(name, args[0], changes);
        return Reflect.apply(call, module, args);
      };
      return [name, Object.assign(guard, call)];
    }),
  );

/** From now on, this process writes no file, and reads none outside of the repository. */
export function refuseDisk(): void {
  const asked = guarded(promises as unknown as Functions);
  // A function that returns a promise says what is wrong with it, and does not throw.
  const later = Object.fromEntries(
    Object.entries(asked).map(([name, call]) => [
      name,
      typeof call === "function" && call !== (promises as never)[name]
        ? async (...args: unknown[]) => call(...args)
        : call,
    ]),
  );
  const now = { ...guarded(fs as unknown as Functions), promises: later };
  mock.module("node:fs/promises", () => ({ ...later, default: later }));
  mock.module("node:fs", () => ({ ...now, default: now }));
  // The lock of a workspace is a database.
  mock.module("bun:sqlite", () => ({
    Database: class {
      constructor(path: string) {
        check("A database", path, true);
      }
    },
  }));
  const { file, write } = Bun;
  Object.assign(Bun, {
    file: (target: string | URL, options?: BlobPropertyBag) => {
      check("Bun.file", target, false);
      return file(target, options);
    },
    write: async (target: string, ...rest: [string]) => {
      check("Bun.write", target, true);
      return write(target, ...rest);
    },
  });
}

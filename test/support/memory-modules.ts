/**
 * How Bun finds the file that an import means, for files in memory. It knows what the extensions of
 * the tests use, and `test/real/disk.real.ts` compares it with Bun.
 */
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { Disk } from "../../src/infrastructure/adapters/persistence/disk.ts";

const ENDINGS = ["", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs", ".json"];

type Target = string | { readonly [condition: string]: Target };

interface Package {
  readonly name?: string;
  readonly main?: string;
  readonly exports?: Target;
  readonly imports?: Readonly<Record<string, Target>>;
}

export function findInMemory(
  disk: Pick<Disk, "isFile" | "isFolder" | "readNow">,
  folder: string,
  specifier: string,
  how: "import" | "require" = "import",
): string {
  const packageIn = (at: string): Package | null => {
    const path = join(at, "package.json");
    return disk.isFile(path) ? JSON.parse(disk.readNow(path)) : null;
  };
  const fileAt = (path: string): string | undefined => {
    const file = ENDINGS.map((ending) => path + ending).find(disk.isFile);
    if (file || !disk.isFolder(path)) return file;
    const main = packageIn(path)?.main;
    return (main && fileAt(join(path, main))) || fileAt(join(path, "index"));
  };
  /** Of several conditions, the first one that applies counts. */
  const targetOf = (target: Target | undefined): string | undefined => {
    if (target === undefined || typeof target === "string") return target;
    const key = Object.keys(target).find((k) => k === how || k === "default");
    return key && targetOf(target[key]);
  };
  const inPackage = (at: string, target: Target | undefined) => {
    const path = targetOf(target);
    if (path === undefined) return undefined;
    return path.startsWith(".")
      ? fileAt(join(at, path))
      : findInMemory(disk, at, path, how);
  };
  const find = (): string | undefined => {
    if (isAbsolute(specifier) || /^\.{1,2}[\\/]/.test(specifier)) {
      return fileAt(resolve(folder, specifier));
    }
    const [name = "", rest = ""] =
      specifier.match(/^(@[^/]+\/[^/]+|[^/]+)(.*)$/)?.slice(1) ?? [];
    for (let at = folder; ; at = dirname(at)) {
      const own = packageIn(at);
      if (specifier.startsWith("#") && own) {
        return inPackage(at, own.imports?.[specifier]);
      }
      if (own?.name === name && own.exports && !rest) {
        return inPackage(at, own.exports);
      }
      const installed = join(at, "node_modules", name);
      if (disk.isFolder(installed)) {
        const { exports } = packageIn(installed) ?? {};
        return exports && !rest
          ? inPackage(installed, exports)
          : fileAt(join(installed, rest.replaceAll("/", sep)));
      }
      if (dirname(at) === at) return undefined;
    }
  };
  const found = find();
  if (found) return found;
  throw new Error(`Cannot find module '${specifier}' from '${folder}'`);
}

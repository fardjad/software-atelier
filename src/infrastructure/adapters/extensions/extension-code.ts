/**
 * Says which code an extension runs, without running it. Somebody allows exactly this code, so a
 * change of any of these files needs their permission again.
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { sourceFolder } from "../../shared/code-version.ts";
import type { DiscoveredWorkspaceExtension } from "./discover.ts";
import {
  importsIn,
  jsxImportsOf,
  resolveImport,
  settingsFor,
} from "./imports.ts";

export interface ExtensionCode {
  /** Changes with every change of a file below, and of what an import means. */
  readonly digest: string;
  /** Changes with the files that its server module needs. Null if it has none. */
  readonly serverDigest: string | null;
  /** The hash of each file, by its real path. */
  readonly files: ReadonlyMap<string, string>;
  /** The real paths of the entries, because one can be a link. */
  readonly serverEntry: string | null;
  readonly clientEntry: string | null;
}

/**
 * What the browser already has, by the name with which an extension imports it. `main.tsx` puts
 * it there, so the browser runs no other copy of these.
 */
export const BROWSER_RUNTIME: Readonly<Record<string, string>> = {
  react: "React",
  "react/jsx-runtime": "jsxRuntime",
  "react/jsx-dev-runtime": "jsxRuntime",
  "react-dom": "ReactDOM",
  "react-dom/client": "ReactDOMClient",
  "software-atelier/client": "atelierClient",
  "software-atelier/model": "atelierModel",
};

/** Atelier only reads these. An extension that imports one still has it in its code. */
const NO_CODE: ReadonlySet<string> = new Set([".md", ".txt", ".yaml", ".yml"]);

let ownFolder: string | null | undefined;

/** Files that came with this installation of Atelier. The user trusts them already. */
export function isAtelierFile(path: string): boolean {
  if (ownFolder === undefined) {
    const source = sourceFolder();
    ownFolder = source ? realpathSync(source) : null;
  }
  if (!ownFolder) return false;
  const [top = ""] = relative(ownFolder, path).split(sep);
  return ["src", "node_modules", "package.json"].includes(top);
}

/** Reads it from the disk each time. Null if the extension has no code. */
export function readExtensionCode({
  dir,
  serverModule,
  clientModule,
}: Pick<
  DiscoveredWorkspaceExtension,
  "dir" | "serverModule" | "clientModule"
>): ExtensionCode | null {
  if (!serverModule && !clientModule) return null;
  const folder = realpathSync(dir);
  const files = new Map<string, string>();
  /** Which file each import means. Another one can be meant without a change in any file. */
  const links = new Set<string>();
  const settings = settingsFor(folder);
  const read = (path: string): ReadFile => {
    const file = readCached(path);
    files.set(path, file.hash);
    return file;
  };

  /** Reads these files, what they import, and what that imports. */
  const follow = (start: readonly string[], inBrowser: boolean) => {
    const seen = new Set<string>();
    const packages = new Set<string>();
    const waiting = [...start];
    for (let path = waiting.pop(); path; path = waiting.pop()) {
      if (seen.has(path) || isAtelierFile(path)) continue;
      seen.add(path);
      // A package can choose its files while it runs, and has others for the browser.
      const inPackage = packageOf(path);
      if (inPackage && !packages.has(inPackage)) {
        packages.add(inPackage);
        waiting.push(...filesIn(inPackage));
      }
      const { imports } = read(path);
      const implied =
        !inPackage && /x$/.test(path) ? jsxImportsOf(settings) : [];
      for (const name of [...imports, ...implied]) {
        if (inBrowser && Object.hasOwn(BROWSER_RUNTIME, name)) continue;
        const found = resolveImport(name, dirname(path));
        if (!found) continue;
        const target = realpathSync(found);
        links.add([nameOf(path), name, nameOf(target)].join("\0"));
        waiting.push(target);
      }
    }
  };

  const nameOf = (path: string) => relative(folder, path).split(sep).join("/");
  const digest = () => digestOf(nameOf, files, links);
  const entry = (kind: string, module: string | null) => {
    if (!module) return null;
    const path = realpathSync(module);
    links.add([kind, nameOf(path)].join("\0"));
    return path;
  };

  const serverEntry = entry("server", serverModule);
  if (serverEntry) follow([serverEntry], false);
  const serverDigest = serverEntry ? digest() : null;
  const clientEntry = entry("client", clientModule);
  const own = filesIn(folder).filter(
    (file) => !NO_CODE.has(extname(file).toLowerCase()),
  );
  follow(own, true);
  // Bun looks there for what an import means.
  for (const { path } of settings) read(realpathSync(path));

  return { digest: digest(), serverDigest, files, serverEntry, clientEntry };
}

function digestOf(
  nameOf: (path: string) => string,
  files: ReadonlyMap<string, string>,
  links: ReadonlySet<string>,
): string {
  const lines = [
    ...[...files].map(([path, own]) => ["file", nameOf(path), own].join("\0")),
    ...links,
  ];
  const hash = new Bun.CryptoHasher("sha256");
  // As JSON, so that no name of a file can look like two lines.
  return hash.update(JSON.stringify(lines.sort())).digest("hex");
}

interface ReadFile {
  readonly hash: string;
  readonly imports: readonly string[];
}

/** By path. A package can have thousands of files, and the web app asks often. */
const cache = new Map<string, ReadFile & { readonly version: string }>();

function readCached(path: string): ReadFile {
  const { ino, size, mtimeNs, ctimeNs } = statSync(path, { bigint: true });
  // A program can set `mtime` back, but not `ctime`.
  const version = [ino, size, mtimeNs, ctimeNs].join(":");
  const known = cache.get(path);
  if (known?.version === version) return known;
  const bytes = readFileSync(path);
  const file = {
    version,
    hash: Bun.CryptoHasher.hash("sha256", bytes, "hex"),
    imports: importsIn(path, () => bytes.toString()).map((i) => i.path),
  };
  cache.set(path, file);
  return file;
}

/** The folder of the installed package that a file belongs to. */
export function packageOf(path: string): string | undefined {
  const parts = path.split(sep);
  const at = parts.lastIndexOf("node_modules");
  if (at < 0) return undefined;
  const length = parts[at + 1]?.startsWith("@") ? 3 : 2;
  return parts.length > at + length
    ? parts.slice(0, at + length).join(sep)
    : undefined;
}

/** Without hidden files and installed packages, which count only if something imports them. */
function filesIn(folder: string): readonly string[] {
  const files: string[] = [];
  const visited = new Set<string>();
  const visit = (dir: string) => {
    const real = realpathSync(dir);
    if (visited.has(real)) return;
    visited.add(real);
    for (const name of readdirSync(real)) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const path = join(real, name);
      // A link can lead nowhere.
      const found = statSync(path, { throwIfNoEntry: false });
      if (found?.isDirectory()) visit(path);
      else if (found?.isFile()) files.push(realpathSync(path));
    }
  };
  visit(folder);
  return files;
}

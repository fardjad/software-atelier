import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, extname, isAbsolute, join } from "node:path";
import { discoverWorkspaceExtensions } from "../adapters/extensions/workspace-extensions.ts";
import type { WebAppCode } from "../protocol/web-app.ts";
import {
  type AtelierCode,
  hashOnDisk,
  sourceFolder,
} from "../shared/code-version.ts";

const LOADERS: Readonly<Record<string, "ts" | "tsx" | "js" | "jsx">> = {
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  // Bun allows JSX in `.js`, but not in `.mjs` and `.cjs`.
  ".js": "jsx",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
};

const isEnvFile = (path: string) =>
  /(^|[\\/])\.env[^\\/]*(?:[\\/]|$)/.test(path);

/** Whether a package of this name is installed here, or is the one that the folder is part of. */
function hasPackage(name: string, folder: string): boolean {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, "node_modules", name))) return true;
    try {
      const own = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
      if (own?.name === name) return true;
    } catch {
      // No package here, or one that cannot be read.
    }
    if (dirname(at) === at) return false;
  }
}

/** The file that an import names, or undefined if there is none now. */
function resolveImport(specifier: string, folder: string): string | undefined {
  // `#name` is an import that the package declares for itself.
  if (!/^[.#]/.test(specifier) && !isAbsolute(specifier)) {
    // Asking Bun for a package that is not there can make it look for it online.
    const name = specifier
      .split("/")
      .slice(0, specifier.startsWith("@") ? 2 : 1)
      .join("/");
    if (!hasPackage(name, folder)) return undefined;
  }
  try {
    return Bun.resolveSync(specifier, folder);
  } catch {
    return undefined;
  }
}

/** Bun's cache exposes interpreted modules, including dynamic imports from a compiled executable. */
export function trackWebAppCode(workspace: string, core: AtelierCode) {
  // Only server code is read at startup. The rest of an extension is read again while running.
  const inventory = () =>
    discoverWorkspaceExtensions(workspace).entries.flatMap(
      ({ folder, serverModule }) =>
        serverModule ? [{ folder, serverModule }] : [],
    );
  const initialEntries = inventory();
  const initialInventory = JSON.stringify(initialEntries);
  const external = new Map<string, string>();
  const seen = new Set<string>();
  const loadedCore: Record<string, string> = {};
  const compiled = !sourceFolder();

  function record(path: string) {
    if (!isAbsolute(path) || seen.has(path) || isEnvFile(path)) return;
    seen.add(path);
    const key = core.keyOf(path);
    const coreHash = compiled ? undefined : core.files[key];
    if (coreHash !== undefined) {
      loadedCore[key] = coreHash;
    } else {
      const hash = hashOnDisk(path);
      if (hash !== undefined) external.set(path, hash);
    }
  }

  /** Imports that named no file at the start. An extension loads once one of them does. */
  const missing: { specifier: string; folder: string }[] = [];
  const traced = new Set<string>();

  /**
   * Records a file and everything that it imports, as written in it. An extension that fails to
   * load leaves no list of what it read, and a fix can be in any of these files.
   */
  function trace(path: string) {
    if (!isAbsolute(path) || traced.has(path) || isEnvFile(path)) return;
    traced.add(path);
    record(path);
    const loader = LOADERS[extname(path)];
    if (!loader || core.files[core.keyOf(path)] !== undefined) return;
    let imports: Bun.Import[];
    try {
      imports = new Bun.Transpiler({ loader }).scanImports(
        readFileSync(path, "utf8"),
      );
    } catch {
      // Its own mistake is here, so its hash shows the fix.
      return;
    }
    for (const { kind, path: specifier } of imports) {
      // What a module imports while it runs is in the cache once it did.
      if (kind === "dynamic-import" || isBuiltin(specifier)) continue;
      if (specifier === "bun" || specifier.startsWith("bun:")) continue;
      const folder = dirname(path);
      const found = resolveImport(specifier, folder);
      if (found === undefined) missing.push({ specifier, folder });
      else trace(found);
    }
  }

  // In an interpreted process, Bun lists imports but omits the entry script (also for runCli).
  if (!compiled) record(Bun.main);
  // A module with a syntax error might never enter the import cache, nor what it imports.
  for (const { serverModule } of initialEntries) trace(serverModule);
  const captureImports = () => {
    for (const path of Object.keys(require.cache)) record(path);
  };
  captureImports();

  function status(): WebAppCode {
    const files = compiled ? core.files : loadedCore;
    let changed =
      JSON.stringify(inventory()) !== initialInventory ||
      missing.some((m) => resolveImport(m.specifier, m.folder) !== undefined) ||
      (!compiled && core.changed(Object.keys(files)));
    if (!changed) {
      for (const [path, hash] of external) {
        if (hashOnDisk(path) === hash) continue;
        changed = true;
        break;
      }
    }
    return { folder: core.folder, version: core.version, files, changed };
  }
  return { captureImports, status };
}

import { dirname, isAbsolute } from "node:path";
import {
  type DiscoveredWorkspaceExtension,
  discoverWorkspaceExtensions,
} from "../adapters/extensions/discover.ts";
import { importsIn, resolveImport } from "../adapters/extensions/imports.ts";
import type { WebAppCode } from "../protocol/web-app.ts";
import {
  type AtelierCode,
  hashOnDisk,
  sourceFolder,
} from "../shared/code-version.ts";

const isEnvFile = (path: string) =>
  /(^|[\\/])\.env[^\\/]*(?:[\\/]|$)/.test(path);

/** Bun's cache exposes interpreted modules, including dynamic imports from a compiled executable. */
export function trackWebAppCode(workspace: string, core: AtelierCode) {
  /** The server modules that the web app imported, or tried to. */
  const imported: DiscoveredWorkspaceExtension[] = [];
  /** Whether an extension has gone, or has another file as its server module now. */
  const isGone = () => {
    const { entries } = discoverWorkspaceExtensions(workspace);
    return imported.some(
      ({ folder, serverModule }) =>
        entries.find((e) => e.folder === folder)?.serverModule !== serverModule,
    );
  };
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
    if (core.files[core.keyOf(path)] !== undefined) return;
    // A file with a mistake has no imports here. Its own hash shows the fix.
    for (const { kind, path: specifier } of importsIn(path)) {
      // What a module imports while it runs is in the cache once it did.
      if (kind === "dynamic-import") continue;
      const folder = dirname(path);
      const found = resolveImport(specifier, folder);
      if (found === undefined) missing.push({ specifier, folder });
      else trace(found);
    }
  }

  // In an interpreted process, Bun lists imports but omits the entry script (also for runCli).
  if (!compiled) record(Bun.main);
  const captureImports = () => {
    for (const path of Object.keys(require.cache)) record(path);
  };
  captureImports();

  function status(): WebAppCode {
    const files = compiled ? core.files : loadedCore;
    let changed =
      isGone() ||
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
  /** Call it before the server module of an extension is imported. */
  function addExtension(extension: DiscoveredWorkspaceExtension) {
    imported.push(extension);
    // One with a mistake might never enter the import cache, nor what it imports.
    if (extension.serverModule) trace(extension.serverModule);
  }

  return { addExtension, captureImports, status };
}

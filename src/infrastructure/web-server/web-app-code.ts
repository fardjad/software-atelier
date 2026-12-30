import { isAbsolute } from "node:path";
import { discoverWorkspaceExtensions } from "../adapters/extensions/workspace-extensions.ts";
import type { WebAppCode } from "../protocol/web-app.ts";
import {
  type AtelierCode,
  hashOnDisk,
  sourceFolder,
} from "../shared/code-version.ts";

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
    if (
      !isAbsolute(path) ||
      seen.has(path) ||
      /(^|[\\/])\.env[^\\/]*(?:[\\/]|$)/.test(path)
    )
      return;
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

  // In an interpreted process, Bun lists imports but omits the entry script (also for runCli).
  if (!compiled) record(Bun.main);
  // A module with a syntax error might never enter the import cache.
  for (const { serverModule } of initialEntries) record(serverModule);
  const captureImports = () => {
    for (const path of Object.keys(require.cache)) record(path);
  };
  captureImports();

  function status(): WebAppCode {
    const files = compiled ? core.files : loadedCore;
    let changed =
      JSON.stringify(inventory()) !== initialInventory ||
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

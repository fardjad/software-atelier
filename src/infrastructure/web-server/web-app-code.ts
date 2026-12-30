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
  const inventory = () =>
    JSON.stringify(discoverWorkspaceExtensions(workspace).entries);
  const initialInventory = inventory();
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
  const captureImports = () => {
    for (const path of Object.keys(require.cache)) record(path);
  };
  captureImports();

  function status(): WebAppCode {
    const files = compiled ? core.files : loadedCore;
    let changed =
      inventory() !== initialInventory ||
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

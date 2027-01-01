/** Finds the extensions of a workspace. It runs none of their code. */
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface DiscoveredWorkspaceExtension {
  /** The name of its folder. */
  readonly folder: string;
  readonly dir: string;
  readonly serverModule: string | null;
  readonly clientModule: string | null;
}

export interface DiscoveredWorkspaceExtensions {
  readonly extensionsDir: string;
  readonly entries: readonly DiscoveredWorkspaceExtension[];
}

function findEntrypoint(
  dir: string,
  basename: "server" | "client",
): string | null {
  for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
    const candidate = join(dir, `${basename}${ext}`);
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/** What the folder of an extension has. */
export const extensionAt = (dir: string): DiscoveredWorkspaceExtension => ({
  folder: basename(dir),
  dir,
  serverModule: findEntrypoint(dir, "server"),
  clientModule: findEntrypoint(dir, "client"),
});

/**
 * Discovers unified project-local Playbooks and Extensions under `<workspaceDir>/extensions/<folder>/`.
 */
export function discoverWorkspaceExtensions(
  workspaceDir: string,
): DiscoveredWorkspaceExtensions {
  const extensionsDir = resolve(workspaceDir, "extensions");
  if (!existsSync(extensionsDir) || !statSync(extensionsDir).isDirectory()) {
    return {
      extensionsDir,
      entries: [],
    };
  }

  const entries: DiscoveredWorkspaceExtension[] = [];

  for (const entry of readdirSync(extensionsDir).sort()) {
    if (entry.startsWith(".")) continue;
    const extDir = join(extensionsDir, entry);
    if (!statSync(extDir).isDirectory()) continue;
    entries.push(extensionAt(extDir));
  }

  return { extensionsDir, entries };
}

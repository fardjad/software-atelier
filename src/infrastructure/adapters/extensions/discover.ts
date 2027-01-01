/** Finds the extensions of a workspace. It runs none of their code. */
import { basename, join, resolve } from "node:path";
import { DISK, type Disk } from "../persistence/disk.ts";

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
  disk: Disk,
  dir: string,
  basename: "server" | "client",
): string | null {
  for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
    const candidate = join(dir, `${basename}${ext}`);
    if (disk.isFile(candidate)) return candidate;
  }
  return null;
}

/** What the folder of an extension has. */
export const extensionAt = (
  dir: string,
  disk: Disk = DISK,
): DiscoveredWorkspaceExtension => ({
  folder: basename(dir),
  dir,
  serverModule: findEntrypoint(disk, dir, "server"),
  clientModule: findEntrypoint(disk, dir, "client"),
});

/**
 * Discovers unified project-local Playbooks and Extensions under `<workspaceDir>/extensions/<folder>/`.
 */
export function discoverWorkspaceExtensions(
  workspaceDir: string,
  disk: Disk = DISK,
): DiscoveredWorkspaceExtensions {
  const extensionsDir = resolve(workspaceDir, "extensions");
  if (!disk.isFolder(extensionsDir)) {
    return {
      extensionsDir,
      entries: [],
    };
  }

  const entries: DiscoveredWorkspaceExtension[] = [];

  for (const entry of disk.listNow(extensionsDir).sort()) {
    if (entry.startsWith(".")) continue;
    const extDir = join(extensionsDir, entry);
    if (!disk.isFolder(extDir)) continue;
    entries.push(extensionAt(extDir, disk));
  }

  return { extensionsDir, entries };
}

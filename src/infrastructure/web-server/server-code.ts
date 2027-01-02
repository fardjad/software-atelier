import { dirname, isAbsolute, resolve } from "node:path";
import {
  type DiscoveredWorkspaceExtension,
  discoverWorkspaceExtensions,
} from "../adapters/extensions/discover.ts";
import { importsIn, resolveImport } from "../adapters/extensions/imports.ts";
import { DISK, type Disk } from "../adapters/persistence/disk.ts";
import type { ServerCode } from "../protocol/server.ts";
import { type AtelierCode, sourceFolder } from "../shared/code-version.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";

const isEnvFile = (path: string) =>
  /(^|[\\/])\.env[^\\/]*(?:[\\/]|$)/.test(path);

/** Packages rarely change, and there are many files in them, so they are not looked at each time. */
const PACKAGES_EVERY_MS = 1000;
const isInPackage = (path: string) => /[\\/]node_modules[\\/]/.test(path);

/** How long it waits for more, before it records what was imported. */
const CAPTURE_MS = 250;

/** What this process loaded from packages stays as it was, so the first hash counts. */
const loadedPackages = new Map<string, string | undefined>();

/** Bun's cache exposes interpreted modules, including dynamic imports from a compiled executable. */
export function trackServerCode(
  /** As the extensions of the server were found with it. */
  workspace: string,
  core: AtelierCode,
  /** Where the extensions are, and the timers, if they are not those of this machine. */
  {
    disk = DISK,
    timers = TIMERS,
  }: { readonly disk?: Disk; readonly timers?: Timers | undefined } = {},
) {
  // Bun names the real path of a module, also if the workspace was opened through a link.
  const folders = [resolve(workspace), disk.realPathNow(workspace)];
  const isInWorkspace = (path: string) =>
    folders.some((folder) => path.startsWith(folder));
  /** The server modules that the server imported, or tried to. */
  const imported: DiscoveredWorkspaceExtension[] = [];
  /** Whether an extension has gone, or has another file as its server module now. */
  const isGone = () => {
    const { entries } = discoverWorkspaceExtensions(workspace, disk);
    return imported.some(
      ({ folder, serverModule }) =>
        entries.find((e) => e.folder === folder)?.serverModule !== serverModule,
    );
  };
  /** The files of extensions, and others that are neither of Atelier nor of its packages. */
  const external = new Map<string, string>();
  const packages = new Map<string, string>();
  const seen = new Set<string>();
  const loadedCore: Record<string, string> = {};
  const compiled = !sourceFolder();

  const hashes = new Map<string, { version: string; hash: string }>();
  /** Undefined for a file that is not there, or that cannot be read. */
  const hashOf = (path: string): string | undefined => {
    try {
      const version = disk.versionNow(path);
      if (version === null) return undefined;
      const known = hashes.get(path);
      if (known?.version === version) return known.hash;
      const bytes = disk.readBytesNow(path);
      const hash = Bun.CryptoHasher.hash("sha256", bytes, "hex");
      hashes.set(path, { version, hash });
      return hash;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code) return undefined;
      throw error;
    }
  };

  function record(path: string) {
    if (!isAbsolute(path) || seen.has(path) || isEnvFile(path)) return;
    seen.add(path);
    if (isInPackage(path) && !isInWorkspace(path)) {
      if (!loadedPackages.has(path)) loadedPackages.set(path, hashOf(path));
      const hash = loadedPackages.get(path);
      if (hash !== undefined) packages.set(path, hash);
      return;
    }
    const key = core.keyOf(path);
    const coreHash = compiled ? undefined : core.files[key];
    if (coreHash !== undefined) {
      loadedCore[key] = coreHash;
    } else {
      const hash = hashOf(path);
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
    for (const { kind, path: specifier } of importsIn(path, () =>
      disk.readNow(path),
    )) {
      // What a module imports while it runs is in the cache once it did.
      if (kind === "dynamic-import") continue;
      const folder = dirname(path);
      const found = resolveImport(disk, specifier, folder);
      if (found === undefined) missing.push({ specifier, folder });
      else trace(found);
    }
  }

  // In an interpreted process, Bun lists imports but omits the entry script (also for runCli).
  if (!compiled) record(Bun.main);
  let stopTimer: (() => void) | undefined;
  /** Records what was imported until now. Going through all modules takes some milliseconds. */
  const captureImports = () => {
    stopTimer?.();
    stopTimer = undefined;
    for (const path of Object.keys(require.cache)) record(path);
  };
  /** For what may have imported a module for the first time, such as a route. */
  const captureSoon = () => {
    stopTimer ??= timers.after(CAPTURE_MS, captureImports);
  };

  const isChanged = (files: ReadonlyMap<string, string>) =>
    [...files].some(([path, hash]) => hashOf(path) !== hash);
  let packagesChanged = false;
  let lookedAt = Number.NEGATIVE_INFINITY;
  const havePackagesChanged = () => {
    const now = performance.now();
    if (now - lookedAt >= PACKAGES_EVERY_MS) {
      packagesChanged = isChanged(packages);
      lookedAt = now;
    }
    return packagesChanged;
  };

  function status(): ServerCode {
    // An extension can have imported something just now. Atelier can wait for the timer.
    if (stopTimer && imported.length > 0) captureImports();
    const files = compiled ? core.files : loadedCore;
    const changed =
      isGone() ||
      missing.some(
        (m) => resolveImport(disk, m.specifier, m.folder) !== undefined,
      ) ||
      (!compiled && core.changed(Object.keys(files))) ||
      isChanged(external) ||
      havePackagesChanged();
    return { folder: core.folder, version: core.version, files, changed };
  }
  /** Call it before the server module of an extension is imported. */
  function addExtension(extension: DiscoveredWorkspaceExtension) {
    imported.push(extension);
    // One with a mistake might never enter the import cache, nor what it imports.
    if (extension.serverModule) trace(extension.serverModule);
  }

  const close = () => stopTimer?.();

  return { addExtension, captureImports, captureSoon, status, close };
}

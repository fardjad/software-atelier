import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import type { WebAppCode } from "../protocol/web-app.ts";
import { serveCommand } from "./shell-quote.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
type FileHashes = Readonly<Record<string, string>>;
const packageVersion = z.object({ version: z.string() });

export interface AtelierCode {
  readonly folder: string;
  readonly version: string;
  readonly files: FileHashes;
  readonly fingerprint: string;
  keyOf(path: string): string;
  changed(keys: readonly string[]): boolean;
}

export const sourceFolder = (): string | undefined =>
  getEmbeddedAssets() ? undefined : ROOT;

export function fileHash(path: string): string {
  return Bun.CryptoHasher.hash("sha256", readFileSync(path), "hex");
}

export function hashOnDisk(path: string): string | undefined {
  try {
    return fileHash(path);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (
      ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EISDIR"].includes(
        err.code ?? "",
      )
    )
      return undefined;
    throw error;
  }
}

/** Also used at build time, so bundled and installed code use the same path keys and hashes. */
export function atelierFileHashes(folder: string): FileHashes {
  const paths = Array.from(new Bun.Glob("src/**/*.{ts,tsx}").scanSync(folder))
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .map((path) => path.split(sep).join("/"))
    .sort();
  return Object.fromEntries(
    paths.map((path) => [path, fileHash(join(folder, path))]),
  );
}

/** Capture the caller's installation before it waits or sends requests. */
export function captureAtelierCode(installation?: string): AtelierCode {
  const embedded = installation === undefined ? getEmbeddedAssets() : null;
  const folder = installation ?? (embedded ? dirname(process.execPath) : ROOT);
  const files = embedded?.atelierFiles ?? atelierFileHashes(folder);
  const version =
    embedded?.version ??
    packageVersion.parse(
      JSON.parse(readFileSync(join(folder, "package.json"), "utf8")),
    ).version;
  return {
    folder,
    version,
    files,
    // Browser code reloads separately. Controller compatibility is about the server and agents.
    fingerprint: Bun.CryptoHasher.hash(
      "sha256",
      JSON.stringify(
        Object.entries(files)
          .filter(([path]) => !path.includes("/web-ui/"))
          .sort(),
      ),
      "hex",
    ),
    keyOf: (path: string) => relative(folder, path).split(sep).join("/"),
    changed: (keys: readonly string[]) =>
      !embedded &&
      keys.some(
        (key) =>
          Object.hasOwn(files, key) &&
          hashOnDisk(join(folder, key)) !== files[key],
      ),
  };
}

export type CodeCompatibility =
  | { readonly older: null }
  | {
      readonly older: "web-app" | "caller" | "unknown";
      readonly message: string;
    };

/** Uses build/startup hashes rather than mtimes or absolute paths. Never loads the web app's code. */
export function compareWebAppCode(
  webApp: WebAppCode,
  caller: AtelierCode,
  /** Of the web app, to name it in the command that restarts it. */
  workspaceDir?: string,
): CodeCompatibility {
  const order = Bun.semver.order(webApp.version, caller.version);
  if (order < 0 || (order === 0 && webApp.changed)) {
    return {
      older: "web-app",
      message: `The web app runs older code. Restart it with: ${workspaceDir === undefined ? "atelier serve" : serveCommand(workspaceDir)}`,
    };
  }
  if (order > 0 || caller.changed(Object.keys(webApp.files))) {
    return {
      older: "caller",
      message:
        "This command runs older code. Restart it with the current Atelier installation.",
    };
  }
  if (
    Object.entries(webApp.files).some(
      ([path, hash]) => caller.files[path] !== hash,
    )
  ) {
    return {
      older: "unknown",
      message: `The web app (${webApp.folder}) and this command (${caller.folder}) run different copies of Atelier ${caller.version}. Use the same installation for both.`,
    };
  }
  return { older: null };
}

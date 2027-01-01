import { readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import type { ServerCode } from "../protocol/server.ts";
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

/** A file that changed this recently can change again without getting another time. */
const SETTLED_MS = 2000;

const known = new Map<
  string,
  { readonly stamp: string; readonly hash: string }
>();

/** Reads a file again only if it changed, because the server asks for all of them at each command. */
export function fileHash(path: string): string {
  const { mtimeMs, ctimeMs, size, ino } = statSync(path);
  const stamp = `${mtimeMs} ${ctimeMs} ${size} ${ino}`;
  const before = known.get(path);
  if (before?.stamp === stamp) return before.hash;
  const hash = Bun.CryptoHasher.hash("sha256", readFileSync(path), "hex");
  if (Date.now() - Math.max(mtimeMs, ctimeMs) > SETTLED_MS) {
    known.set(path, { stamp, hash });
  } else known.delete(path);
  return hash;
}

function hashOnDisk(path: string): string | undefined {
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

let ownCode: AtelierCode | undefined;

/**
 * The code that this process runs, as it was when somebody asked first. Ask before you wait or send
 * requests, because the files can change meanwhile.
 */
export function captureAtelierCode(installation?: string): AtelierCode {
  if (installation !== undefined) return codeIn(installation);
  ownCode ??= looksRarely(codeIn());
  return ownCode;
}

const LOOKS_EVERY_MS = 1000;

/**
 * There are hundreds of files, and a server is asked at each command. What it misses for a moment,
 * the command finds itself, because it compares the files that it just read.
 */
function looksRarely(code: AtelierCode): AtelierCode {
  const looks = new Map<string, { readonly at: number; changed: boolean }>();
  return {
    ...code,
    changed: (keys) => {
      const now = performance.now();
      return keys.some((key) => {
        const last = looks.get(key);
        if (last && now - last.at < LOOKS_EVERY_MS) return last.changed;
        const changed = code.changed([key]);
        looks.set(key, { at: now, changed });
        return changed;
      });
    },
  };
}

function codeIn(installation?: string): AtelierCode {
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
      readonly older: "server" | "caller" | "unknown";
      readonly message: string;
    };

/** Uses build/startup hashes rather than mtimes or absolute paths. Never loads the server's code. */
export function compareServerCode(
  server: ServerCode,
  caller: AtelierCode,
  /** Of the server, to name it in the command that restarts it. */
  workspaceDir?: string,
): CodeCompatibility {
  const order = Bun.semver.order(server.version, caller.version);
  if (order < 0 || (order === 0 && server.changed)) {
    return {
      older: "server",
      message: `The Atelier server runs older code. Restart it with: ${workspaceDir === undefined ? "atelier serve" : serveCommand(workspaceDir)}`,
    };
  }
  if (order > 0 || caller.changed(Object.keys(server.files))) {
    return {
      older: "caller",
      message:
        "This command runs older code. Restart it with the current Atelier installation.",
    };
  }
  if (
    Object.entries(server.files).some(
      ([path, hash]) => caller.files[path] !== hash,
    )
  ) {
    return {
      older: "unknown",
      message: `The Atelier server (${server.folder}) and this command (${caller.folder}) run different copies of Atelier ${caller.version}. Use the same installation for both.`,
    };
  }
  return { older: null };
}

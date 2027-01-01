/** Keeps the registry of people and keys in a file, which all web apps of a user share. */
import { mkdirSync, watch } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type {
  KeyRegistry,
  RegistryChange,
  RegistryResult,
} from "../../../application/access/index.ts";
import {
  type ActivityEntry,
  actorOfKey,
  EMPTY_REGISTRY,
  type Registry,
} from "../../../model/index.ts";
import { type ActivityLog, accessActivity } from "../activity-log.ts";
import { WorkspaceLock } from "../persistence/workspace-lock.ts";

const FILE = "access.json";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Keeps what it does not know. A file that it cannot read stops everything and is not replaced. */
function parse(text: string, path: string): Registry {
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    // The message below is for both.
  }
  const { signingKey: _key, self: _self, ...maps } = EMPTY_REGISTRY;
  if (
    !isObject(saved) ||
    Object.keys(maps).some((m) => m in saved && !isObject(saved[m]))
  ) {
    throw new Error(
      `Atelier cannot read who may do what: ${path} is damaged. Restore it from a backup. If you have none, move it away. Then everybody has to sign in again.`,
    );
  }
  return { ...EMPTY_REGISTRY, ...saved };
}

function entryOfChange(
  registry: Registry,
  { by, ...change }: RegistryChange,
): ActivityEntry {
  const actor = by && actorOfKey(registry, by);
  return {
    at: new Date().toISOString(),
    ...(actor ? { actor } : {}),
    ...change,
  };
}

/**
 * By path. Each web app and command of this process has an object of its own for the same file, and
 * nobody changes what was read.
 */
const lastRead = new Map<
  string,
  { readonly version: string; readonly registry: Registry }
>();

export class RegistryFile implements KeyRegistry {
  readonly #folder: string;
  readonly #path: string;
  readonly #lock: WorkspaceLock;
  readonly #log: ActivityLog;

  constructor(folder: string) {
    this.#folder = folder;
    this.#path = join(folder, FILE);
    this.#lock = new WorkspaceLock(join(folder, "access.lock"));
    this.#log = accessActivity(folder);
  }

  /** Always what is saved now, because another web app can have ended a key. */
  async read(): Promise<Registry> {
    const version = await this.#version();
    if (version === null) return EMPTY_REGISTRY;
    const last = lastRead.get(this.#path);
    if (last?.version === version) return last.registry;
    const registry = parse(await readFile(this.#path, "utf8"), this.#path);
    lastRead.set(this.#path, { version, registry });
    return registry;
  }

  async change<T>(
    apply: (
      current: Registry,
    ) => RegistryResult<T> | Promise<RegistryResult<T>>,
  ): Promise<T> {
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    return this.#lock.run(async () => {
      const current = await this.read();
      const [next, result, change] = await apply(current);
      if (next !== current) await this.#write(next);
      if (change) await this.#log.add(entryOfChange(next, change));
      return result;
    });
  }

  /** Adds a line about something that is saved elsewhere, such as the key of a provider. */
  async note(change: RegistryChange): Promise<void> {
    await this.#log.add(entryOfChange(await this.read(), change));
  }

  /** Calls back after each change, also of another web app. */
  watch(onChange: () => void): () => void {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const watcher = watch(this.#folder, (_event, name) => {
      if (name === null || name === FILE) onChange();
    });
    return () => watcher.close();
  }

  /** The file is always replaced as a whole, so each version is another file. */
  async #version(): Promise<string | null> {
    try {
      const { ino, size, mtimeNs } = await stat(this.#path, { bigint: true });
      return `${ino}:${size}:${mtimeNs}`;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  }

  async #write(registry: Registry): Promise<void> {
    const temporary = `${this.#path}.${crypto.randomUUID()}.tmp`;
    try {
      const file = await open(temporary, "wx", 0o600);
      try {
        await file.writeFile(`${JSON.stringify(registry, null, 2)}\n`);
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, this.#path);
      const version = await this.#version();
      if (version) lastRead.set(this.#path, { version, registry });
    } finally {
      await rm(temporary, { force: true });
    }
  }
}

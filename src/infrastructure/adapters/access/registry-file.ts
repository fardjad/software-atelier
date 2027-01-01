/** Keeps the registry of people and keys in a file, which all web apps of a user share. */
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
import { DISK, type Disk, replaceFile } from "../persistence/disk.ts";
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
  readonly #disk: Disk;

  constructor(folder: string, disk: Disk = DISK) {
    this.#disk = disk;
    this.#folder = folder;
    this.#path = join(folder, FILE);
    this.#lock = new WorkspaceLock(join(folder, "access.lock"), {
      tryLock: disk.tryLock,
    });
    this.#log = accessActivity(folder, disk);
  }

  /** Always what is saved now, because another web app can have ended a key. */
  async read(): Promise<Registry> {
    const version = await this.#disk.version(this.#path);
    if (version === null) return EMPTY_REGISTRY;
    const last = lastRead.get(this.#path);
    if (last?.version === version) return last.registry;
    const registry = parse(await this.#disk.read(this.#path), this.#path);
    lastRead.set(this.#path, { version, registry });
    return registry;
  }

  async change<T>(
    apply: (
      current: Registry,
    ) => RegistryResult<T> | Promise<RegistryResult<T>>,
  ): Promise<T> {
    await this.#disk.makeFolder(this.#folder, 0o700);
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
    return this.#disk.watch(this.#folder, (name) => {
      if (name === null || name === FILE) onChange();
    });
  }

  async #write(registry: Registry): Promise<void> {
    await replaceFile(
      this.#disk,
      this.#path,
      `${JSON.stringify(registry, null, 2)}\n`,
    );
    const version = await this.#disk.version(this.#path);
    if (version) lastRead.set(this.#path, { version, registry });
  }
}

import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";

const DEFAULT_TIMEOUT_MS = 30_000;

function isBusy(err: unknown): boolean {
  const code = (err as { readonly code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("SQLITE_BUSY");
}

/**
 * Cross-process write lock backed by a SQLite write transaction on an otherwise empty file.
 * The operating system releases it when the holder exits, so a crash cannot leave it stuck.
 */
export class WorkspaceLock {
  readonly #path: string;
  readonly #timeoutMs: number;
  readonly #whenAcquired: () => Promise<void>;
  readonly #held = new AsyncLocalStorage<{ active: boolean }>();

  constructor(
    path: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    /** Runs right after the lock is taken, before anything else. */
    whenAcquired: () => Promise<void> = async () => {},
  ) {
    this.#path = path;
    this.#timeoutMs = timeoutMs;
    this.#whenAcquired = whenAcquired;
  }

  /** Whether the code that asks runs while it holds the lock. */
  get isHeld(): boolean {
    return this.#held.getStore()?.active ?? false;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    // `active` guards against work that outlives the lock but inherited its async context.
    if (this.isHeld) return fn();

    const db = await this.#acquire();
    const holder = { active: true };
    try {
      return await this.#held.run(holder, async () => {
        await this.#whenAcquired();
        return fn();
      });
    } finally {
      holder.active = false;
      db.close();
    }
  }

  async #acquire(): Promise<Database> {
    const deadline = Date.now() + this.#timeoutMs;
    for (;;) {
      const db = new Database(this.#path, { create: true });
      try {
        // Never block the event loop: the current holder may live in this process.
        db.run("PRAGMA busy_timeout = 0");
        db.run("BEGIN IMMEDIATE");
        return db;
      } catch (err) {
        db.close();
        if (!isBusy(err)) throw err;
        if (Date.now() >= deadline) {
          throw new Error(
            `Timed out after ${this.#timeoutMs} ms waiting for another Atelier process to finish writing.`,
          );
        }
      }
      await Bun.sleep(5 + Math.random() * 15);
    }
  }
}

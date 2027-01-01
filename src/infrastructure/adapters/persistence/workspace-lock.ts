import { Database } from "bun:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";

const DEFAULT_TIMEOUT_MS = 30_000;

function isBusy(err: unknown): boolean {
  const code = (err as { readonly code?: unknown } | null)?.code;
  return typeof code === "string" && code.startsWith("SQLITE_BUSY");
}

/**
 * Takes a SQLite write lock without blocking. The OS releases it if the process exits.
 * Keep the file in place: deleting it would let another process lock a different inode.
 */
export function tryFileLock(path: string): (() => void) | null {
  const db = new Database(path, { create: true });
  try {
    db.run("PRAGMA busy_timeout = 0");
    db.run("BEGIN IMMEDIATE");
    return () => db.close();
  } catch (err) {
    db.close();
    if (!isBusy(err)) throw err;
    return null;
  }
}

/** Cross-process workspace write lock, reentrant for work in the same async context. */
export class WorkspaceLock {
  readonly #path: string;
  readonly #timeoutMs: number;
  readonly #whenAcquired: () => Promise<void>;
  readonly #tryLock: typeof tryFileLock;
  /** Whoever asked first is first, so that nobody waits forever while others come and go. */
  readonly #waiting: symbol[] = [];
  readonly #held = new AsyncLocalStorage<{ active: boolean }>();

  constructor(
    path: string,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    /** Runs right after the lock is taken, before anything else. */
    whenAcquired: () => Promise<void> = async () => {},
    tryLock = tryFileLock,
  ) {
    this.#path = path;
    this.#timeoutMs = timeoutMs;
    this.#whenAcquired = whenAcquired;
    this.#tryLock = tryLock;
  }

  /** Whether the code that asks runs while it holds the lock. */
  get isHeld(): boolean {
    return this.#held.getStore()?.active ?? false;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    // `active` guards against work that outlives the lock but inherited its async context.
    if (this.isHeld) return fn();

    const release = await this.#acquire();
    const holder = { active: true };
    try {
      return await this.#held.run(holder, async () => {
        await this.#whenAcquired();
        return fn();
      });
    } finally {
      holder.active = false;
      release();
    }
  }

  async #acquire(): Promise<() => void> {
    // Not the time of day, which can be changed meanwhile.
    const deadline = performance.now() + this.#timeoutMs;
    const own = Symbol();
    this.#waiting.push(own);
    try {
      for (;;) {
        const release =
          this.#waiting[0] === own ? this.#tryLock(this.#path) : null;
        if (release) return release;
        if (performance.now() >= deadline) {
          throw new Error(
            `Timed out after ${this.#timeoutMs} ms waiting for another Atelier process to finish writing.`,
          );
        }
        await Bun.sleep(5 + Math.random() * 15);
      }
    } finally {
      this.#waiting.splice(this.#waiting.indexOf(own), 1);
    }
  }
}

/**
 * Waiting without a clock. Nothing that a test uses is outside of its process, so whatever goes on
 * there needs turns of the event loop, and no time.
 */
import { canStartPrograms } from "./no-programs.ts";
import { PATIENCE_MS } from "./patience.ts";

/** One turn, in which everything that can go on does so once. */
export const turn = (): Promise<void> =>
  new Promise((resolve) => void setImmediate(resolve));

/** Does something after so many turns, unless it is stopped before. */
export function afterTurns(count: number, run: () => void): () => void {
  let left = count;
  let isStopped = false;
  const next = () => {
    if (isStopped) return;
    if (left-- > 0) setImmediate(next);
    else run();
  };
  setImmediate(next);
  return () => {
    isStopped = true;
  };
}

/** Enough for whatever would happen next. After that, a test can say that nothing did. */
export async function aMoment(): Promise<void> {
  for (let i = 0; i < 300; i++) await turn();
}

/** Many times more than anything needs. What a thread of Bun does, such as an import, takes most. */
const MOST_TURNS = 3_000_000;

/** In `test/real/`, something outside of the process happens, which takes time and not turns. */
const isReal = canStartPrograms();

/** Waits for something that happens. The limit is only there to say what did not. */
export async function until<T>(
  what: string,
  check: () => T | Promise<T>,
): Promise<NonNullable<T>> {
  const end = performance.now() + PATIENCE_MS;
  for (let turns = 0; isReal ? performance.now() < end : turns < MOST_TURNS; ) {
    const found = await check();
    if (found) return found;
    // It asks less often after a while, because some questions take long themselves.
    const next = turns + 1 + Math.floor(turns / 100);
    for (; turns < next; turns++) await turn();
  }
  throw new Error(`It did not happen: ${what}`);
}

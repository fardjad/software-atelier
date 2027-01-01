/**
 * The time of the tests. It always starts at the same moment, and only moves when a test says so, so
 * nothing depends on the day or on how fast the machine is. What measures with `performance.now()`
 * still sees the real one.
 */
import { setSystemTime } from "bun:test";

/** When every test starts. */
export const START = Date.parse("2027-01-01T12:00:00.000Z");

/** Shared like this, because Bun can load this module once for the preload and once for a test. */
const NOW = Symbol.for("atelier.test.now");
const shared = globalThis as { [NOW]?: number };

/** Called once for all tests, before anything reads the time. */
export function stopClock(): void {
  shared[NOW] = START;
  Date.now = () => shared[NOW] ?? START;
  // Not with `setSystemTime` of Bun, which gives each new file the real time until its first test.
  globalThis.Date = new Proxy(Date, {
    construct: (date, args, asked) =>
      Reflect.construct(date, args.length > 0 ? args : [Date.now()], asked),
  });
}

/** Sets the time. Each test starts at the usual one again. In `test/real/`, the real one goes on. */
export function setTime(time?: number | Date): void {
  if (shared[NOW] === undefined) setSystemTime(time);
  else shared[NOW] = Number(time ?? START);
}

export const moveTime = (ms: number): void => setTime(Date.now() + ms);

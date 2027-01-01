/** The time of a test, which only moves when the test says so. */
import { setSystemTime } from "bun:test";
import type { Timers } from "../../src/infrastructure/shared/timers.ts";

/** Such a short time only bundles what happens at once, so nobody has to move the time for it. */
const BUNDLES_MS = 100;

export interface TestTimers extends Timers {
  /** Moves the time of everything that runs in this process, and runs what is due until then. */
  readonly moveOn: (ms: number) => Promise<void>;
}

/** Put the time back with `setSystemTime()` after the test. */
export function testTimers(): TestTimers {
  const waiting = new Set<{ due: number; readonly run: () => void }>();
  let passed = 0;
  const wait = (ms: number, run: () => void) => {
    const entry = { due: passed + ms, run };
    waiting.add(entry);
    return { entry, stop: () => void waiting.delete(entry) };
  };
  const after: Timers["after"] = (ms, run) => {
    if (ms <= BUNDLES_MS) {
      const timer = setTimeout(run);
      return () => clearTimeout(timer);
    }
    const { entry, stop } = wait(ms, () => {
      waiting.delete(entry);
      run();
    });
    return stop;
  };
  return {
    after,
    every: (ms, run) => {
      if (ms <= BUNDLES_MS) {
        const timer = setInterval(run, 5);
        return () => clearInterval(timer);
      }
      const { entry, stop } = wait(ms, () => {
        entry.due += ms;
        run();
      });
      return stop;
    },
    sleep: (ms) => new Promise((resolve) => after(ms, resolve)),
    moveOn: async (ms) => {
      const end = passed + ms;
      for (;;) {
        const next = [...waiting]
          .filter((w) => w.due <= end)
          .sort((a, b) => a.due - b.due)[0];
        const until = next?.due ?? end;
        setSystemTime(Date.now() + until - passed);
        passed = until;
        if (!next) return;
        next.run();
        // What it started goes as far as it can.
        await Bun.sleep(0);
      }
    },
  };
}

/** Waiting. It is behind an interface, so that tests can move the time forward and do not wait. */
export interface Timers {
  /** Calls `run` once after this time. Returns how to stop it. */
  readonly after: (ms: number, run: () => void) => () => void;
  /** Calls `run` again and again. Returns how to stop it. */
  readonly every: (ms: number, run: () => void) => () => void;
  readonly sleep: (ms: number) => Promise<void>;
}

export const TIMERS: Timers = {
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  every: (ms, run) => {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  },
  sleep: (ms) => Bun.sleep(ms),
};

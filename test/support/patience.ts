/**
 * How long a test in `test/real/` waits for something before it fails. It costs nothing if it
 * happens. A machine of CI can be many times slower, and the start of a program alone can take
 * seconds on a busy one.
 */
export const PATIENCE_MS = process.env.CI ? 30_000 : 15_000;

/** For a test that waits for several things. `bun run test` gives this to each one. */
export const LIMIT_MS = process.env.CI ? 90_000 : 20_000;

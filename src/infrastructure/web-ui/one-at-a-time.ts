/**
 * Runs something again and again, but never twice at the same time. Everybody who asks while it
 * runs waits for one more run that starts afterwards, so each gets a result from after the question.
 */
export function oneAtATime(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const start = (): Promise<void> => {
    const now = run().finally(() => {
      running = null;
    });
    running = now;
    return now;
  };
  return () => {
    if (!running) return start();
    next ??= running
      .catch(() => {})
      .then(() => {
        next = null;
        return start();
      });
    return next;
  };
}

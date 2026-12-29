export interface IterationHost {
  /** Runs a change that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T>;
  notify(reason: string): void;
}

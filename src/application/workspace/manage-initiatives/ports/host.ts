export interface InitiativeHost {
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  notify(reason: string): void;
}

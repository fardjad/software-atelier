export interface InitiativeLifecycle {
  /** Closes the work whose origin is gone. */
  refreshStored(): Promise<void>;
}

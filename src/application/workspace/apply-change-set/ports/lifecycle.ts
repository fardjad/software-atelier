export interface ChangeSetLifecycle {
  /** Closes or continues the work that the saved records decide about. */
  refreshStored(): Promise<void>;
}

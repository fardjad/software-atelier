/** An initiative that is in the workspace, but cannot be used until somebody changes its files. */
export interface RefusedInitiative {
  readonly id: string;
  readonly reason: string;
}

/** An initiative, with the name that its data on this machine has. */
export interface InitiativeRef {
  readonly id: string;
  readonly localName: string;
}

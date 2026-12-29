export interface OperationClaims {
  /** Fails if the work of this claim was withdrawn. */
  assertHeld(claimId: string): Promise<unknown>;
}

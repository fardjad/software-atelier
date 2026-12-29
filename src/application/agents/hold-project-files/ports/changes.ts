export interface ProjectChanges {
  /** Call this when work starts. `detect` compares with this moment. */
  remember(claimId: string, initiativeId: string): Promise<void>;
  detect(
    claimId: string,
    initiativeId: string,
  ): Promise<{
    readonly changes: { readonly files: readonly string[] };
  } | null>;
}

import type { OriginOverview } from "../../../../model/index.ts";

/** What the agent of a claim gets to know besides its tasks. */
export interface ClaimContext {
  /** The origins of a kind that agents can read about. */
  overview(kind: string): Promise<readonly OriginOverview[]>;
  /** Remembers where claimed work starts, to find out later what it changed. */
  readonly changes?:
    | { remember(claimId: string, initiativeId: string): Promise<void> }
    | undefined;
}

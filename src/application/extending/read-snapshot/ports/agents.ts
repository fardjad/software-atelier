import type { ExternalAgentState } from "../../../../model/index.ts";

export interface SnapshotAgents {
  /** Why tasks cannot start, by task id. */
  holdups(): Promise<{
    readonly taskHoldups?: Readonly<Record<string, string>>;
    readonly taskMissingRoles?: Readonly<Record<string, string>>;
  }>;
  listExternalAgents(): Promise<readonly ExternalAgentState[]>;
}

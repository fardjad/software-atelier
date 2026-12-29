import type { OperationContext } from "../../../../model/index.ts";

/** What an operation can read and change. */
export interface OperationContent {
  snapshot(): ReturnType<OperationContext["read"]>;
  /** Parses the edits, and saves all of them or none. */
  applyChangeSet: OperationContext["applyChangeSet"];
  reconcileWith: OperationContext["reconcile"];
}

export interface OperationSignals {
  sendTask: OperationContext["sendTask"];
  listTasks: OperationContext["listTasks"];
  noteSaved: OperationContext["noteSaved"];
  noteAligned: OperationContext["noteAligned"];
  /** Adds what an agent saved through an operation to what its claim changed. */
  noteChanged(claimId: string, ids: readonly string[]): Promise<void>;
}

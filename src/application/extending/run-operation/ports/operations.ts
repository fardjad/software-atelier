import type { OwnedOperation } from "../../../../model/index.ts";

export interface InitiativeOperations {
  /** The operations that can run in the current initiative. */
  listOperations(): Promise<readonly OwnedOperation[]>;
}

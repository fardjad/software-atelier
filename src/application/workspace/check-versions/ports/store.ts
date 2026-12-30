import type { InitiativeRef } from "../../manage-initiatives/initiative-ref.ts";
import type {
  GatePlaybook,
  LocalVersions,
  StoredVersions,
} from "../upgrade-gate.ts";

export interface VersionState {
  readonly stored: StoredVersions;
  readonly playbooks: readonly GatePlaybook[];
}

export interface VersionStore {
  /** Finishes an interrupted write, which may have changed the versions. */
  recoverVersionState(): Promise<void>;
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  readVersionState(): Promise<VersionState>;
  readLocalVersions(): Promise<LocalVersions | null>;
  findInitiative(idOrName: string): Promise<InitiativeRef | null>;
}

import type {
  Initiative,
  InitiativeSummary,
  PlaybookPhase,
} from "../../../../model/index.ts";
import type { InitiativeRef, RefusedInitiative } from "../initiative-ref.ts";

export interface InitiativeStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  listInitiatives(): Promise<readonly InitiativeSummary[]>;
  listRefusedInitiatives(): Promise<readonly RefusedInitiative[]>;
  /** Null if it is not here. Fails if it cannot be used. */
  findInitiative(idOrName: string): Promise<InitiativeRef | null>;
  /** Null if there is none. */
  getOpenInitiativeId(): Promise<string | null>;
  /** Opens an initiative for everyone who does not name one. */
  openInitiative(id: string): Promise<void>;
  createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId?: string;
    readonly id?: string;
  }): Promise<Initiative>;
  /** Also deletes everything about it on this machine. */
  deleteInitiative(idOrName: string): Promise<void>;
  getInitiative(): Promise<Initiative>;
  saveInitiative(initiative: Initiative): Promise<void>;
  getSnapshot(): Promise<{
    readonly initiative: Initiative;
    readonly playbook: {
      readonly phases: readonly PlaybookPhase[];
      readonly requiredPhases?: readonly string[];
    };
  }>;
}

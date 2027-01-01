import type {
  ActorId,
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
  getOpenInitiativeId(person?: ActorId): Promise<string | null>;
  /** Opens an initiative for a person, or for everybody who has not opened another one. */
  openInitiative(id: string, person?: ActorId): Promise<void>;
  /** Makes everything inside `fn` read this initiative, whichever one is open. */
  runInInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId?: string;
    readonly id?: string;
    /** Whom it is open for from now on. Without one, it is open for everybody. */
    readonly person?: ActorId;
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

import type {
  AlignmentPolicy,
  PlaybookTemplateDependency,
} from "./alignment.ts";
import type { ArchivePolicy } from "./archive.ts";
import type { CollectionSpec } from "./collections.ts";
import type { PlaybookPhase } from "./completion.ts";
import type { PhaseId } from "./initiative.ts";
import type { PageTemplate } from "./templates.ts";

/** What a coding agent has to change in the stored data of the version before this one. */
export interface DataUpgrade {
  /** The version that the data has afterwards. */
  readonly to: number;
  /** Instructions in Markdown for the data in Git, with paths from the workspace folder. */
  readonly git?: string;
  /** The same for the data in `.local/`, which every machine has for itself. */
  readonly local?: string;
}

/** What Core reads of a Playbook here. `Playbook` adds the rest. */
export interface WorkspacePlaybook {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: string;
  /** The version of the data that it stores. It only changes when existing data has to change. */
  readonly dataVersion?: number;
  /** What changed in each version of the data, for the agent that upgrades a workspace. */
  readonly upgrades?: readonly DataUpgrade[];
  /** Ids that it had before, so that initiatives with one of them still find the instructions. */
  readonly earlierIds?: readonly string[];
  /** Phases that remain enabled on every initiative instantiated from this Playbook. */
  readonly requiredPhases?: readonly PhaseId[];
  /** Intra-phase or cross-template dependency edges declared by this Playbook. */
  readonly templateDependencies?: readonly PlaybookTemplateDependency[];
  readonly phases: readonly PlaybookPhase[];
  readonly templates: readonly PageTemplate[];
  readonly alignment?: AlignmentPolicy;
  readonly archive?: ArchivePolicy;
}

/** The part of `PlaybookBundle` that says how the workspace handles its pages and records. */
export interface WorkspaceBundle {
  readonly collections: readonly CollectionSpec[];
  readonly alignment?: AlignmentPolicy;
  readonly archive?: ArchivePolicy;
}

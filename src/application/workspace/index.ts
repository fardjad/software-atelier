/** The interface of the workspace area. Other areas import only this. */
export {
  ApplyChangeSet,
  applyChangeSet,
  parseChangeSet,
} from "./apply-change-set/apply-change-set.ts";
export { Archive, type ArchiveInput } from "./archive/archive.ts";
export { CheckVersions } from "./check-versions/check-versions.ts";
export {
  CORE_DATA_VERSION,
  CORE_UPGRADES,
} from "./check-versions/core-upgrades.ts";
export {
  assertCurrentVersions,
  completeLocalVersions,
  type GatePlaybook,
  type LocalVersions,
  OLDEST_DATA_VERSION,
  type StoredInitiativeVersion,
  type StoredVersions,
  WorkspaceVersionError,
} from "./check-versions/upgrade-gate.ts";
export {
  type CallerRights,
  type ChangeAuthor,
  ContentChanges,
  PHASES,
} from "./content-changes.ts";
export {
  type DeletedPages,
  DeletePages,
  type DeletePagesInput,
} from "./delete-pages/delete-pages.ts";
export {
  InitiativeIdError,
  InitiativeNotFoundError,
  NoInitiativeError,
  RecordIdError,
  WorkspaceNotEmptyError,
} from "./errors.ts";
export {
  type InitiativeRef,
  ManageInitiatives,
  type RefusedInitiative,
} from "./manage-initiatives/manage-initiatives.ts";
export {
  type CompactOutline,
  ReadContent,
} from "./read-content/read-content.ts";
export { Reconcile } from "./reconcile/reconcile.ts";
export { SavePage } from "./save-page/save-page.ts";
export { SaveRecord } from "./save-record/save-record.ts";
export { Search } from "./search/search.ts";
export {
  Unarchive,
  type Unarchived,
  type UnarchiveInput,
  type UnarchivePreview,
} from "./unarchive/unarchive.ts";

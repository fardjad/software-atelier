export { subjectOf } from "./infrastructure/web-ui/access/actor-names.ts";
export { mayDo } from "./infrastructure/web-ui/access/may-do.ts";
export { SavedBy } from "./infrastructure/web-ui/access/SavedBy.tsx";
export {
  AgentChoice,
  type AutoRule,
  handledBy,
  TaskAgentChoice,
  WithAgentChoice,
} from "./infrastructure/web-ui/agents/AgentChoice.tsx";
export {
  addComment,
  type ClientSnapshot,
  type Contributor,
  cancelSignal,
  closeIteration,
  contributorUrl,
  deleteRecord,
  emitSignal,
  fetchDocsExplorer,
  fetchSnapshot,
  fetchValidation,
  isStaticReadOnlyMode,
  listRecords,
  RevisionConflict,
  reconcileArtifacts,
  savePage,
  searchInitiative,
  sendQueuedComments,
  upsertRecord,
} from "./infrastructure/web-ui/api.ts";
export { InitiativeLink } from "./infrastructure/web-ui/components/AtelierLink.tsx";
export { HoverTip } from "./infrastructure/web-ui/components/HoverTip.tsx";
export { MarkdownViewer } from "./infrastructure/web-ui/components/MarkdownViewer.tsx";
export {
  useDraft,
  useWarnBeforeLeaving,
} from "./infrastructure/web-ui/drafts.ts";
export {
  type BlockRenderer,
  type BlockRenderProps,
  listSidebarViews,
  type PlaceholderRenderer,
  type PlaceholderRenderProps,
  type PlaybookClient,
  type PlaybookContextAction,
  type PlaybookPageStatusProps,
  type PlaybookScreens,
  type PlaybookViewsSpec,
  registerBlocks,
  registerPlaceholders,
  registerPlaybookClient,
  registerPlaybookViews,
  registerSidebarViews,
  resolveBlock,
  resolvePlaceholder,
  resolvePlaybookViews,
  resolveSidebarView,
  type SidebarViewRenderProps,
  type SidebarViewSpec,
  type WorkspaceClientExtension,
} from "./infrastructure/web-ui/extending/block-registry.ts";
export { scrollToAnchor } from "./infrastructure/web-ui/scroll-to.ts";
export { AwaitedRecordLink } from "./infrastructure/web-ui/signals/AwaitedRecordLink.tsx";
export { TaskWaitNotice } from "./infrastructure/web-ui/signals/TaskWaitNotice.tsx";
export {
  ClaimTimeChart,
  type ImpactTile,
  ImpactTiles,
  impactTilesOf,
  PhaseCommentsChart,
} from "./infrastructure/web-ui/workspace/ImpactParts.tsx";
export { sectionElementId } from "./infrastructure/web-ui/workspace/page-sections.ts";

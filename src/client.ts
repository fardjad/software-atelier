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
  saveImpact,
  savePage,
  searchInitiative,
  sendQueuedComments,
  upsertRecord,
} from "./infrastructure/web/client/api.ts";
export {
  type BlockRenderer,
  type BlockRenderProps,
  listSidebarViews,
  type PlaceholderRenderer,
  type PlaceholderRenderProps,
  type PlaybookContextAction,
  type PlaybookPageStatusProps,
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
} from "./infrastructure/web/client/block-registry.ts";
export {
  AgentChoice,
  type AutoRule,
  handledBy,
  TaskAgentChoice,
  WithAgentChoice,
} from "./infrastructure/web/client/components/AgentChoice.tsx";
export {
  AtelierImpactView,
  type AtelierImpactViewProps,
  type ImpactTile,
  type MeasureHint,
} from "./infrastructure/web/client/components/AtelierImpactView.tsx";
export {
  AwaitedRecordLink,
  recordAnchor,
} from "./infrastructure/web/client/components/AwaitedRecordLink.tsx";
export { HoverTip } from "./infrastructure/web/client/components/HoverTip.tsx";
export { MarkdownViewer } from "./infrastructure/web/client/components/MarkdownViewer.tsx";
export {
  useDraft,
  useWarnBeforeLeaving,
} from "./infrastructure/web/client/drafts.ts";

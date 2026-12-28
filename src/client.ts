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
} from "./infrastructure/web/client/block-registry.ts";
export {
  AgentChoice,
  type AutoRule,
  handledBy,
  TaskAgentChoice,
  WithAgentChoice,
} from "./infrastructure/web/client/components/AgentChoice.tsx";
export { InitiativeLink } from "./infrastructure/web/client/components/AtelierLink.tsx";
export {
  AwaitedRecordLink,
  recordAnchor,
} from "./infrastructure/web/client/components/AwaitedRecordLink.tsx";
export { HoverTip } from "./infrastructure/web/client/components/HoverTip.tsx";
export {
  CheckMeasuresButton,
  ClaimTimeChart,
  type ImpactTile,
  ImpactTiles,
  impactTilesOf,
  MeasureEditor,
  type MeasureHint,
  MeasureList,
  MeasureScore,
  OutcomeBadge,
  PhaseCommentsChart,
} from "./infrastructure/web/client/components/ImpactParts.tsx";
export { MarkdownViewer } from "./infrastructure/web/client/components/MarkdownViewer.tsx";
export { TaskWaitNotice } from "./infrastructure/web/client/components/TaskWaitNotice.tsx";
export {
  useDraft,
  useWarnBeforeLeaving,
} from "./infrastructure/web/client/drafts.ts";
export { sectionElementId } from "./infrastructure/web/client/page-sections.ts";

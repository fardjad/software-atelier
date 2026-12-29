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
  saveImpact,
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
export {
  AwaitedRecordLink,
  recordAnchor,
} from "./infrastructure/web-ui/signals/AwaitedRecordLink.tsx";
export { TaskWaitNotice } from "./infrastructure/web-ui/signals/TaskWaitNotice.tsx";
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
} from "./infrastructure/web-ui/workspace/ImpactParts.tsx";
export { sectionElementId } from "./infrastructure/web-ui/workspace/page-sections.ts";

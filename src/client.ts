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
  flushComments,
  isStaticReadOnlyMode,
  listRecords,
  RevisionConflict,
  reconcileArtifacts,
  saveImpact,
  savePage,
  searchInitiative,
  upsertRecord,
} from "./infrastructure/web/client/api.ts";
export {
  type CustomBlockRenderer,
  type CustomBlockRenderProps,
  type InlineEmbedRenderer,
  type InlineEmbedRenderProps,
  listRegisteredCustomBlocks,
  listRegisteredInlineEmbeds,
  listRegisteredSidebarViews,
  type PlaybookContextAction,
  type PlaybookPageStatusProps,
  type PlaybookViewsSpec,
  registerBlocks,
  registerCustomBlocks,
  registerInlineEmbed,
  registerPlaybookClient,
  registerPlaybookViews,
  registerSidebarViews,
  resolveCustomBlock,
  resolveInlineEmbed,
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
  AwaitedRecordLink,
  recordAnchor,
} from "./infrastructure/web/client/components/AwaitedRecordLink.tsx";
export { HoverTip } from "./infrastructure/web/client/components/HoverTip.tsx";
export {
  ImpactReportView,
  type ImpactReportViewProps,
  type ImpactTelemetryTile,
  type MeasureHint,
} from "./infrastructure/web/client/components/ImpactReportView.tsx";
export { MarkdownViewer } from "./infrastructure/web/client/components/MarkdownViewer.tsx";
export {
  useDraft,
  useWarnBeforeLeaving,
} from "./infrastructure/web/client/drafts.ts";

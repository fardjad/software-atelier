import {
  AlertTriangle,
  Check,
  Compass,
  Loader2,
  MessageSquarePlus,
  Pencil,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  type ArtifactDriftNode,
  awaitedRecords,
  type Comment,
  type CommentTarget,
  type FoundIssue,
  type Page,
  type PageState,
  type PageTemplate,
  type RecordRef,
  type Signal,
} from "../../../model/index.ts";
import { SavedBy } from "../access/SavedBy.tsx";
import { AgentChoice, WithAgentChoice } from "../agents/AgentChoice.tsx";
import {
  type ClientSnapshot,
  deletePage,
  emitSignal,
  RevisionConflict,
  reconcileArtifacts,
  savePage,
} from "../api.ts";
import { addressHere } from "../browser-address.ts";
import { AtelierLink } from "../components/AtelierLink.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { HeadingLink } from "../components/HeadingLink.tsx";
import { HoverTip, PAGE_STATE_HELP } from "../components/HoverTip.tsx";
import { MarkdownViewer } from "../components/MarkdownViewer.tsx";
import { useDraft } from "../drafts.ts";
import { resolvePlaybookViews } from "../extending/block-registry.ts";
import { AwaitedRecordLink } from "../signals/AwaitedRecordLink.tsx";
import { LinkedRecords } from "./LinkedRecords.tsx";
import {
  type ParsedSectionBlock,
  parseMarkdownSections,
} from "./page-sections.ts";

/** An edit that is not saved yet, with the revision it started from. */
interface PageDraft {
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly revision?: string;
}

interface PageCardProps {
  readonly page: Page;
  readonly pageState?: PageState;
  readonly template: PageTemplate;
  readonly snapshot?: ClientSnapshot;
  readonly comments: readonly Comment[];
  readonly driftNode?: ArtifactDriftNode;
  readonly validationIssues?: readonly FoundIssue[];
  readonly activeSignals?: readonly Signal[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
  readonly onNavigatePage?: (slug: string) => void;
  readonly onDeleted?: () => void;
  readonly onReload?: () => void;
  readonly renderBlock?: (name: string, playbook?: string) => ReactNode;
  readonly onOpenView: (viewId: string, anchor: string) => void;
}

function renderMarkdownSections(
  page: Page,
  blocks: readonly ParsedSectionBlock[],
  comments: readonly Comment[],
  snapshot: ClientSnapshot | undefined,
  sectionCommentsEnabled: boolean,
  onSelectTarget: (target: CommentTarget) => void,
  onFocusComment?: (commentId: string) => void,
  onNavigatePage?: (slug: string) => void,
  renderBlock?: (name: string, playbook?: string) => ReactNode,
  marks?: Readonly<Record<string, string>>,
) {
  const tocItems = blocks.filter(
    (b): b is ParsedSectionBlock & { readonly heading: string } =>
      Boolean(b.heading),
  );
  const minHeadingLevel = tocItems.reduce(
    (min, item) => Math.min(min, item.headingLevel ?? 2),
    3,
  );

  return (
    <div className="space-y-5">
      {tocItems.length >= 2 && (
        <nav
          aria-label="Table of contents"
          data-atelier-component="page-toc"
          className="at-subtle at-border-subtle border px-3.5 py-2.5 text-xs"
        >
          <div className="at-text-muted mb-2 font-mono text-[10px] font-semibold tracking-wider uppercase">
            On this page
          </div>
          <ul className="space-y-1">
            {tocItems.map((item) => {
              const label = item.heading.replace(/[`*_~]/g, "");
              const depth = Math.max(
                0,
                (item.headingLevel ?? 2) - minHeadingLevel,
              );
              return (
                <li
                  key={item.key}
                  style={
                    depth > 0
                      ? {
                          marginLeft: `${depth * 14}px`,
                          paddingLeft: "10px",
                          borderLeft: "1px solid var(--border-default)",
                        }
                      : undefined
                  }
                >
                  <AtelierLink
                    address={addressHere(item.key)}
                    className={`block w-full text-left leading-snug hover:underline ${
                      depth === 0
                        ? "font-medium"
                        : "at-text-support text-[11px]"
                    }`}
                  >
                    {label}
                  </AtelierLink>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      {blocks.map((block, blockIdx) => {
        const bodyMarkdown = block.lines.join("\n").trim();
        const level = block.headingLevel ?? minHeadingLevel;
        const depth = block.heading ? Math.max(0, level - minHeadingLevel) : 0;
        const isMajorSection = Boolean(
          block.heading && depth === 0 && blockIdx > 0,
        );
        const headingSize =
          level === 1
            ? "text-lg font-bold"
            : depth === 0
              ? "text-[17px] font-bold"
              : "text-[15px] font-semibold";

        return (
          <div
            key={block.key}
            id={block.key}
            data-atelier-section
            className={`group ${
              isMajorSection
                ? "at-border-subtle border-t pt-6"
                : depth > 0
                  ? "pt-2"
                  : ""
            }`}
          >
            {marks?.[block.key] && (
              <p className="mb-1">
                <span
                  data-atelier-component="section-mark"
                  className="border px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: "var(--accent-subtle)",
                    borderColor: "var(--accent-bg)",
                    color: "var(--accent-text)",
                  }}
                >
                  {marks[block.key]}
                </span>
              </p>
            )}
            {block.heading &&
              (() => {
                const sectionOpenComments = comments.filter(
                  (c) =>
                    c.status !== "resolved" &&
                    (c.target.id === `${page.slug}#${block.heading}` ||
                      (c.target.textSelection?.pageSlug === page.slug &&
                        c.target.textSelection.heading === block.heading)),
                );
                return (
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h4 className={`at-heading ${headingSize} tracking-tight`}>
                      <HeadingLink anchor={block.key} />
                      <span data-atelier-saved-content="true">
                        <MarkdownViewer content={block.heading} inline />
                      </span>
                    </h4>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {sectionOpenComments.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const first = sectionOpenComments[0];
                            if (first) onFocusComment?.(first.id);
                          }}
                          className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                          style={{
                            backgroundColor: "var(--warn-subtle)",
                            borderColor: "var(--warn-border)",
                            color: "var(--warn-text)",
                          }}
                        >
                          {sectionOpenComments.length} comment
                          {sectionOpenComments.length === 1 ? "" : "s"}
                        </button>
                      )}
                      {sectionCommentsEnabled && (
                        <button
                          type="button"
                          onClick={() =>
                            onSelectTarget({
                              kind: "section",
                              id: `${page.slug}#${block.heading}`,
                              label: `${page.title} → ${block.heading}`,
                            })
                          }
                          className="at-btn-secondary inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] opacity-0 transition group-hover:opacity-100"
                        >
                          <MessageSquarePlus className="h-3 w-3" />
                          Comment on this section
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            {bodyMarkdown && (
              <div data-atelier-saved-content="true">
                <MarkdownViewer
                  content={bodyMarkdown}
                  {...(snapshot ? { snapshot } : {})}
                  comments={comments}
                  onSelectTarget={onSelectTarget}
                  {...(onNavigatePage ? { onNavigatePage } : {})}
                  {...(renderBlock ? { renderBlock } : {})}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The records that agents need before they can finish a page. */
function awaitedFor(
  slug: string,
  { signals }: ClientSnapshot,
): readonly RecordRef[] {
  const found = new Map<string, RecordRef>();
  for (const signal of signals) {
    for (const task of signal.tasks) {
      if (task.status !== "waiting") continue;
      const { target } = task;
      const isAbout =
        (target?.kind === "page" && target.id === slug) ||
        target?.textSelection?.pageSlug === slug;
      if (!isAbout && !task.waitingPages?.includes(slug)) continue;
      for (const ref of awaitedRecords(task)) {
        found.set(`${ref.collection}:${ref.id}`, ref);
      }
    }
  }
  return [...found.values()];
}

export function PageCard({
  page,
  pageState = "open",
  template,
  snapshot,
  comments,
  driftNode,
  validationIssues = [],
  activeSignals = [],
  onSelectTarget,
  onFocusComment,
  onNavigatePage,
  onOpenView,
  onDeleted,
  onReload,
  renderBlock,
}: PageCardProps) {
  const [draft, setDraft] = useDraft<PageDraft | null>(
    `edit-page:${page.slug}`,
    null,
  );
  const editing = draft !== null;
  const PageStatus =
    snapshot && resolvePlaybookViews(snapshot.playbook.id)?.pageStatus;
  const offersActions =
    (snapshot &&
      resolvePlaybookViews(snapshot.playbook.id)?.offersActions?.(
        page,
        snapshot,
      )) ??
    true;
  const actions = offersActions ? template.actions : [];
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflictRevision, setConflictRevision] = useState<string | null>(null);
  const [runningActionId, setRunningActionId] = useState<string | null>(null);
  const [actionAgent, setActionAgent] = useState("");

  const pageOpenComments = comments.filter(
    (c) =>
      c.status !== "resolved" &&
      (c.target.id === page.slug ||
        c.target.id.startsWith(`${page.slug}#`) ||
        c.target.textSelection?.pageSlug === page.slug),
  );
  const openCommentCount = pageOpenComments.length;

  const effectiveGuidance = page.guidance ?? template.guidance;

  const change = (fields: Partial<PageDraft>) =>
    setDraft((current) => current && { ...current, ...fields });

  const handleSave = async (ifRevision = draft?.revision) => {
    if (!draft?.title.trim()) return;
    const { title, summary, body } = draft;
    setSaving(true);
    setSaveError(null);
    setConflictRevision(null);
    try {
      await savePage({
        slug: page.slug,
        phase: page.phase,
        pageType: page.pageType,
        order: page.order,
        title: title.trim(),
        summary: summary.trim(),
        ...(effectiveGuidance ? { guidance: effectiveGuidance } : {}),
        body,
        ...(ifRevision ? { ifRevision } : {}),
      });
      setDraft(null);
    } catch (err) {
      if (err instanceof RevisionConflict) {
        setSaveError(
          err.currentRevision
            ? "This page changed while you were editing, so your version was not saved. Copy anything you want to keep and cancel to see the new version, or replace it with yours."
            : "This page was deleted while you were editing, so your version was not saved.",
        );
        setConflictRevision(err.currentRevision);
      } else {
        setSaveError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const runTemplateAction = async (action: PageTemplate["actions"][number]) => {
    setRunningActionId(action.id);
    try {
      await emitSignal({
        signalTarget: "workspace",
        tasks: [
          {
            action: action.signalAction,
            ...(actionAgent ? { chosenAgent: actionAgent } : {}),
            phase: page.phase,
            target: { kind: "page", id: page.slug, label: page.title },
            message: action.prompt,
            metadata: { templateId: template.id, templateActionId: action.id },
          },
        ],
      });
    } finally {
      setRunningActionId(null);
    }
  };

  return (
    <div className="space-y-6" data-atelier-component="page-view">
      <article
        id={`page-${page.slug}`}
        className="at-surface border p-6 lg:p-8"
        data-atelier-component="page-card"
      >
        <div className="at-border-subtle mb-4 space-y-3 border-b pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="at-text-muted font-mono text-[10px] uppercase">
                {template.label}
              </span>
              <HoverTip
                heading={PAGE_STATE_HELP[pageState].heading}
                body={PAGE_STATE_HELP[pageState].body}
                position="bottom"
              >
                <span
                  className="cursor-help border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                  style={
                    pageState === "settled"
                      ? {
                          backgroundColor: "var(--positive-subtle)",
                          borderColor: "var(--positive-border)",
                          color: "var(--positive-text)",
                        }
                      : pageState === "aligned"
                        ? {
                            backgroundColor: "var(--accent-subtle)",
                            borderColor: "var(--accent-bg)",
                            color: "var(--accent-text)",
                          }
                        : {
                            backgroundColor: "var(--warn-subtle)",
                            borderColor: "var(--warn-border)",
                            color: "var(--warn-text)",
                          }
                  }
                >
                  {pageState}
                </span>
              </HoverTip>
              {openCommentCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const first = pageOpenComments[0];
                    if (first) onFocusComment?.(first.id);
                  }}
                  className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold hover:opacity-80"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  {openCommentCount} open
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {actions.map((act) => {
                const activeForAction = activeSignals.find((s) =>
                  s.tasks.some(
                    (t) =>
                      t.metadata?.templateActionId === act.id &&
                      t.target?.id === page.slug,
                  ),
                );
                const busy =
                  runningActionId === act.id || Boolean(activeForAction);
                return (
                  <button
                    key={act.id}
                    type="button"
                    title={act.description ?? act.prompt}
                    disabled={busy}
                    onClick={() => void runTemplateAction(act)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold disabled:opacity-60 ${
                      act.style === "primary"
                        ? "at-btn-primary"
                        : "at-btn-secondary"
                    }`}
                  >
                    {busy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {activeForAction
                      ? activeForAction.status === "claimed"
                        ? `${act.label} (working…)`
                        : `${act.label} (waiting…)`
                      : act.label}
                  </button>
                );
              })}
              {snapshot && actions[0] && (
                <AgentChoice
                  compact
                  snapshot={snapshot}
                  value={actionAgent}
                  onChange={setActionAgent}
                  auto={{ action: actions[0].signalAction }}
                />
              )}
              {template.capabilities.editableMarkdown && !editing && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft({
                      title: page.title,
                      summary: page.summary,
                      body: page.body,
                      ...(page.revision ? { revision: page.revision } : {}),
                    });
                    setSaveError(null);
                    setConflictRevision(null);
                  }}
                  className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onSelectTarget({
                    kind: "page",
                    id: page.slug,
                    label: page.title,
                  })
                }
                className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Comment
              </button>
              <button
                type="button"
                title={`Delete "${page.title}"`}
                onClick={() => setConfirmDeleteOpen(true)}
                className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold"
                aria-label={`Delete ${page.title}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div>
            <h3
              data-atelier-saved-content="true"
              className="text-xl font-bold tracking-tight"
            >
              {page.title}
            </h3>
            {page.summary && (
              <p
                data-atelier-saved-content="true"
                className="at-text-support mt-1.5 text-sm leading-relaxed"
              >
                <MarkdownViewer content={page.summary} inline />
              </p>
            )}
            <SavedBy
              className="mt-1.5"
              names={{
                Created: page.createdBy,
                "Last changed": page.updatedBy,
                Reconciled: driftNode?.reconciledBy,
              }}
            />
          </div>
        </div>

        {snapshot &&
          awaitedFor(page.slug, snapshot).map((waitsFor) => (
            <p
              key={`${waitsFor.collection}:${waitsFor.id}`}
              role="status"
              data-atelier-component="page-waits"
              className="mb-4 border p-3 text-xs"
              style={{
                backgroundColor: "var(--warn-subtle)",
                borderColor: "var(--warn-border)",
                color: "var(--warn-text)",
              }}
            >
              An agent has not finished this page, because it needs your answer.{" "}
              <AwaitedRecordLink
                snapshot={snapshot}
                waitsFor={waitsFor}
                onOpen={onOpenView}
              />
            </p>
          ))}

        {snapshot && PageStatus && (
          <PageStatus
            page={page}
            snapshot={snapshot}
            onOpenView={onOpenView}
            onReload={() => onReload?.()}
          />
        )}

        {validationIssues.length > 0 &&
          (() => {
            const hasErrors = validationIssues.some(
              (i) => i.severity === "error",
            );
            return (
              <div
                data-atelier-component="validation-banner"
                className="mb-4 border p-3 text-xs"
                style={
                  hasErrors
                    ? {
                        backgroundColor: "var(--danger-subtle)",
                        borderColor: "var(--danger-border)",
                        color: "var(--danger-text)",
                      }
                    : {
                        backgroundColor: "var(--warn-subtle)",
                        borderColor: "var(--warn-border)",
                        color: "var(--warn-text)",
                      }
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {validationIssues.length}{" "}
                      {validationIssues.length === 1 ? "problem" : "problems"}{" "}
                      on this page
                    </span>
                  </div>
                  <WithAgentChoice
                    snapshot={snapshot}
                    auto={{ action: "update-page" }}
                  >
                    {(choice) => (
                      <button
                        type="button"
                        onClick={() =>
                          void emitSignal({
                            tasks: [
                              {
                                action: "update-page",
                                ...choice,
                                phase: page.phase,
                                target: {
                                  kind: "page",
                                  id: page.slug,
                                  label: page.title,
                                },
                                message: `Fix the ${validationIssues.length} problems that \`atelier validate --strict\` finds on the page "${page.slug}", and run it again afterwards.`,
                              },
                            ],
                          })
                        }
                        className="at-btn-primary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold"
                      >
                        <Sparkles className="h-3 w-3" />
                        Fix with an agent
                      </button>
                    )}
                  </WithAgentChoice>
                </div>
                <ul className="mt-2 space-y-1">
                  {validationIssues.map((issue) => (
                    <li
                      key={`${issue.code}-${issue.location}-${issue.message}`}
                      className="font-mono text-[11px]"
                    >
                      [{issue.severity.toUpperCase()} · {issue.foundBy} ·{" "}
                      {issue.code}] {issue.message}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}

        {driftNode?.drifted && (
          <div
            data-atelier-component="drift-banner"
            className="mb-4 border p-3 text-xs"
            style={{
              backgroundColor: "var(--warn-subtle)",
              borderColor: "var(--warn-border)",
              color: "var(--warn-text)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Drifted. {driftNode.driftReasons.length}{" "}
                  {driftNode.driftReasons.length === 1
                    ? "page or record"
                    : "pages or records"}{" "}
                  that this page depends on changed.
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <WithAgentChoice
                  snapshot={snapshot}
                  auto={{ action: "reconcile" }}
                >
                  {(choice) => (
                    <button
                      type="button"
                      onClick={() =>
                        void emitSignal({
                          tasks: [
                            {
                              action: "reconcile",
                              ...choice,
                              phase: page.phase,
                              target: {
                                kind: "page",
                                id: page.slug,
                                label: page.title,
                              },
                              message: `Reconcile the drifted page "${page.slug}". Compare it with what changed, update it if it does not fit any more, and then run \`atelier reconcile --id ${driftNode.id}\`.`,
                            },
                          ],
                        })
                      }
                      className="at-btn-primary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Reconcile with an agent
                    </button>
                  )}
                </WithAgentChoice>
                <button
                  type="button"
                  onClick={() => void reconcileArtifacts([driftNode.id])}
                  className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold"
                >
                  <Check className="h-3 w-3" />
                  Reconcile{" "}
                </button>
              </div>
            </div>
            <p className="mt-2 text-[11px]">
              The page stays drifted when you edit it. Choose Reconcile once it
              fits everything that it depends on, or let an agent check and
              update it.
            </p>
            <ul className="mt-2 space-y-0.5 text-[11px] opacity-90">
              {driftNode.driftReasons.slice(0, 4).map((r) => (
                <li key={r.upstreamId}>
                  • <strong>{r.upstreamLabel}</strong> ({r.upstreamPhase}) —{" "}
                  {r.reason}
                </li>
              ))}
              {driftNode.driftReasons.length > 4 && (
                <li>• +{driftNode.driftReasons.length - 4} more</li>
              )}
            </ul>
          </div>
        )}

        {snapshot && (
          <LinkedRecords
            slug={page.slug}
            snapshot={snapshot}
            onOpenView={onOpenView}
          />
        )}

        {template.blocks.includes("guidance-banner") && effectiveGuidance && (
          <details className="at-subtle at-border-subtle mb-4 border px-3 py-2 text-xs">
            <summary className="at-text-support flex cursor-pointer items-center gap-1.5 font-medium select-none">
              <Compass className="h-3.5 w-3.5 shrink-0" />
              <span>Guidance for the author</span>
            </summary>
            <p className="at-text-support mt-1.5 leading-relaxed">
              {effectiveGuidance}
            </p>
          </details>
        )}

        {!editing &&
          renderBlock &&
          (() => {
            const mdIndex = template.blocks.indexOf("markdown-sections");
            const beforeBlocks =
              mdIndex >= 0
                ? template.blocks
                    .slice(0, mdIndex)
                    .filter(
                      (b) =>
                        b !== "guidance-banner" && b !== "markdown-sections",
                    )
                : [];
            return beforeBlocks.map((block) => {
              const node = renderBlock(block);
              return node ? (
                <div key={block} className="mb-6">
                  {node}
                </div>
              ) : null;
            });
          })()}

        {template.blocks.includes("markdown-sections") &&
          (draft ? (
            <div className="space-y-3">
              <input
                type="text"
                value={draft.title}
                onChange={(e) => change({ title: e.target.value })}
                aria-label="Title"
                placeholder="Title"
                className="at-input w-full px-3 py-1.5 text-sm font-semibold"
              />
              <input
                type="text"
                value={draft.summary}
                onChange={(e) => change({ summary: e.target.value })}
                aria-label="Summary"
                placeholder="Summary in one line"
                className="at-input w-full px-3 py-1.5 text-xs"
              />
              <textarea
                rows={12}
                aria-label="Text of the page"
                value={draft.body}
                onChange={(e) => change({ body: e.target.value })}
                className="at-input w-full p-3 font-mono text-xs leading-relaxed"
              />
              {saveError && (
                <p
                  role="alert"
                  className="border px-3 py-2 text-xs"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  {saveError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                {conflictRevision && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave(conflictRevision)}
                    className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
                  >
                    Replace with mine
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setDraft(null)}
                  className="at-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving || !draft.title.trim()}
                  onClick={() => void handleSave()}
                  className="at-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  Save
                </button>
              </div>
            </div>
          ) : (
            renderMarkdownSections(
              page,
              parseMarkdownSections(page),
              comments,
              snapshot,
              template.capabilities.sectionComments,
              onSelectTarget,
              onFocusComment,
              onNavigatePage,
              renderBlock,
              snapshot &&
                resolvePlaybookViews(snapshot.playbook.id)?.sectionMarks?.(
                  page,
                  snapshot,
                ),
            )
          ))}
      </article>

      {/* Template-declared interactive blocks listed after markdown-sections render below the page */}
      {renderBlock &&
        (() => {
          const mdIndex = template.blocks.indexOf("markdown-sections");
          const afterBlocks =
            mdIndex >= 0
              ? template.blocks
                  .slice(mdIndex + 1)
                  .filter(
                    (b) => b !== "guidance-banner" && b !== "markdown-sections",
                  )
              : template.blocks.filter(
                  (b) => b !== "guidance-banner" && b !== "markdown-sections",
                );
          return afterBlocks.map((block) => {
            const node = renderBlock(block);
            return node ? <div key={block}>{node}</div> : null;
          });
        })()}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={`Delete "${page.title}"?`}
        description="This deletes the page for good. To keep finished work, archive it instead."
        confirmLabel="Delete page"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          void deletePage(page.slug).then(() => onDeleted?.());
        }}
      />
    </div>
  );
}

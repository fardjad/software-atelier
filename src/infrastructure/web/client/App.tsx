import {
  AlertTriangle,
  Bell,
  ChevronRight,
  Crosshair,
  Layers,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SquareDashedMousePointer,
  Sun,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ArtifactDriftNode,
  type CommentTarget,
  type DocsExplorerReport,
  type PhaseId,
  resolveDocumentTemplate,
  type SearchHit,
  type TemplateBlockKind,
  type WorkspaceValidationReport,
} from "../../../model/index.ts";
import { AgentsView } from "./agents/AgentsView.tsx";
import {
  activateInitiative,
  type ClientSnapshot,
  clearInbox,
  closeIteration,
  createInitiative,
  deleteInboxItem,
  deleteInitiative,
  deletePage,
  emitSignal,
  fetchDocsExplorer,
  fetchSnapshot,
  fetchValidation,
  flushComments,
  isStaticReadOnlyMode,
  markInboxRead,
  movePage,
  patchConfig,
  postComment,
  savePage,
  VersionsDiffer,
} from "./api.ts";
import {
  listRegisteredSidebarViews,
  resolveCustomBlock,
  resolvePlaybookViews,
  resolveSidebarView,
} from "./block-registry.ts";
import { AgentActivityBar } from "./components/AgentActivityBar.tsx";
import { AgentChoice, WithAgentChoice } from "./components/AgentChoice.tsx";
import {
  CommentHighlightsLayer,
  resolveTargetElement,
} from "./components/CommentHighlightsLayer.tsx";
import { CommentItem } from "./components/CommentItem.tsx";
import { CommentThread, threadsOf } from "./components/CommentThread.tsx";
import { ConfirmDialog } from "./components/ConfirmDialog.tsx";
import { DocsView } from "./components/DocsView.tsx";
import { DocumentCard } from "./components/DocumentCard.tsx";
import { DriftPreviewModal } from "./components/DriftPreviewModal.tsx";
import { GlobalSearchModal } from "./components/GlobalSearchModal.tsx";
import { ImpactReportView } from "./components/ImpactReportView.tsx";
import { InboxItem } from "./components/InboxItem.tsx";
import { IterationsHistoryView } from "./components/IterationsHistoryView.tsx";
import { PhaseOutline } from "./components/PhaseOutline.tsx";
import { RegionCommentOverlay } from "./components/RegionCommentOverlay.tsx";
import { SelfDevInspector } from "./components/SelfDevInspector.tsx";
import { TextSelectionCommenter } from "./components/TextSelectionCommenter.tsx";
import { UpgradeScreen } from "./components/UpgradeScreen.tsx";
import { useDraft, useWarnBeforeLeaving } from "./drafts.ts";
import {
  formatNavigationUrl,
  type NavigationState,
  type PhaseViewTarget,
  parseNavigationUrl,
  resolveNavigationState,
} from "./navigation.ts";
import { getShownInitiative } from "./shown-initiative.ts";
import { openSocket } from "./socket.ts";
import { usePersistedState } from "./ui-storage.ts";

/**
 * Fallback Initiative Home view for Playbooks that don't register a custom Home component.
 */
function FallbackInitiativeHome({
  snapshot,
  onOpenPhase,
  onOpenPage,
}: {
  readonly snapshot: ClientSnapshot;
  readonly onOpenPhase: (phase: PhaseId) => void;
  readonly onOpenPage: (slug: string) => void;
}) {
  const phases = [...snapshot.playbook.phases].sort(
    (a, b) => a.order - b.order,
  );
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-8">
      <div className="at-surface border p-6">
        <div className="at-text-muted font-mono text-[10px] tracking-wider uppercase">
          {snapshot.playbook.name} · v{snapshot.playbook.version}
        </div>
        <h1 className="mt-1 text-xl font-bold tracking-tight">
          {snapshot.config.title}
        </h1>
        {snapshot.config.goal && (
          <p className="at-text-support mt-2 text-sm leading-relaxed">
            {snapshot.config.goal}
          </p>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {phases.map((phase) => {
          const pages = snapshot.pages.filter((p) => p.phase === phase.id);
          return (
            <div key={phase.id} className="at-surface border p-4">
              <button
                type="button"
                onClick={() => onOpenPhase(phase.id)}
                className="text-left text-sm font-bold hover:underline"
              >
                {phase.label}
              </button>
              <p className="at-text-support mt-1 text-xs">
                {phase.frontPage.goal}
              </p>
              <div className="mt-3 space-y-1">
                {pages.map((p) => (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => onOpenPage(p.slug)}
                    className="at-text-muted block text-left text-xs hover:underline"
                  >
                    • {p.title}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Fallback Phase Cover for Playbooks without a custom phaseCover renderer.
 */
function FallbackPhaseCover({
  snapshot,
  phaseId,
  onOpenPage,
}: {
  readonly snapshot: ClientSnapshot;
  readonly phaseId: PhaseId;
  readonly onOpenPage: (slug: string) => void;
}) {
  const phase = snapshot.playbook.phases.find((p) => p.id === phaseId);
  const pages = snapshot.pages.filter((p) => p.phase === phaseId);
  if (!phase) return null;
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-8">
      <div className="at-surface border p-6">
        <h2 className="text-lg font-bold tracking-tight">{phase.label}</h2>
        <p className="at-text-support mt-1.5 text-sm">{phase.frontPage.goal}</p>
        {phase.frontPage.instructions && (
          <p className="at-text-muted mt-2 text-xs">
            {phase.frontPage.instructions}
          </p>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {pages.map((p) => (
          <button
            key={p.slug}
            type="button"
            onClick={() => onOpenPage(p.slug)}
            className="at-surface cursor-pointer border p-4 text-left hover:opacity-90"
          >
            <div className="text-sm font-semibold">{p.title}</div>
            <p className="at-text-support mt-1 text-xs">{p.summary}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

function phaseLabelOf(snapshot: ClientSnapshot, phaseId: PhaseId): string {
  return (
    snapshot.playbook.phases.find((p) => p.id === phaseId)?.label ?? phaseId
  );
}

export function App() {
  const [snapshot, setSnapshot] = useState<ClientSnapshot | null>(null);
  const [commentAgent, setCommentAgent] = useState("");
  const [versionsDiffer, setVersionsDiffer] = useState<VersionsDiffer | null>(
    null,
  );
  const [docsReport, setDocsReport] = useState<DocsExplorerReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nav, setNav] = useState<NavigationState>(() => ({
    phase: "",
    view: { kind: "initiative-home" },
  }));

  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 899px)").matches,
  );
  const [compactPanel, setCompactPanel] = useState<
    "navigation" | "collaboration" | null
  >(null);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 899px)");
    const update = () => {
      setCompact(query.matches);
      setCompactPanel(null);
    };
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Left & Right resizable/collapsible sidebars
  const [desktopSidebarCollapsed, setSidebarCollapsed] =
    usePersistedState<boolean>(
      "sidebar-collapsed",
      false,
      (v): v is boolean => typeof v === "boolean",
    );
  const [sidebarWidth, setSidebarWidth] = usePersistedState<number>(
    "sidebar-width",
    252,
    (v): v is number => typeof v === "number" && v >= 160 && v <= 560,
  );
  const [resizingSidebar, setResizingSidebar] = useState(false);

  const [rightTab, setRightTab] = usePersistedState<
    "comments" | "inbox" | "self-dev"
  >(
    "right-tab",
    "comments",
    (v): v is "comments" | "inbox" | "self-dev" =>
      v === "comments" || v === "inbox" || v === "self-dev",
  );
  const [desktopRightCollapsed, setRightCollapsed] = usePersistedState<boolean>(
    "right-collapsed",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [rightWidth, setRightWidth] = usePersistedState<number>(
    "right-width",
    320,
    (v): v is number => typeof v === "number" && v >= 220 && v <= 700,
  );
  const [resizingRight, setResizingRight] = useState(false);

  const sidebarCollapsed = !compact && desktopSidebarCollapsed;
  const rightCollapsed = !compact && desktopRightCollapsed;

  // Comments & Inbox state
  const [commentTarget, setCommentTarget] = useDraft<CommentTarget | null>(
    "comment-target",
    null,
  );
  const [commentBody, setCommentBody] = useDraft("comment", "");
  const [dismissedInitiativeId, setDismissedInitiativeId] = useState<
    string | null
  >(null);
  const [commentFilter, setCommentFilter] = useState<
    "active" | "resolved" | "all"
  >("active");
  const [commentScope, setCommentScope] = useState<"all" | "current">("all");
  const [commentSearch, setCommentSearch] = useState("");
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [inboxSearch, setInboxSearch] = useState("");
  const [inboxFilter, setInboxFilter] = useState<"all" | "unread">("all");

  // Overlays & modals
  const [uiFrozen, setUiFrozen] = useState(false);
  const [regionCaptureOpen, setRegionCaptureOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchDocPrefix, setSearchDocPrefix] = useState<string | undefined>(
    undefined,
  );
  const [validationReport, setValidationReport] =
    useState<WorkspaceValidationReport | null>(null);
  const [validationOpen, setValidationOpen] = useState(false);
  const [validating, setValidating] = useState(false);
  const [playbookDialog, setPlaybookDialog] = useState<
    ((close: () => void) => ReactNode) | null
  >(null);
  const [alignPreview, setAlignPreview] = useState<{
    readonly targetLabel: string;
    readonly phase: PhaseId;
    readonly targetId: string;
    readonly driftedPages: readonly ArtifactDriftNode[];
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    readonly title: string;
    readonly description: string;
    readonly primaryLabel?: string;
    readonly onPrimary?: (agent: string) => Promise<void> | void;
    /** Set if the primary action sends work to an agent. */
    readonly choosesAgent?: boolean;
    readonly confirmLabel: string;
    readonly onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmAgent, setConfirmAgent] = useState("");

  // New Initiative & New Page modals
  const [newInitOpen, setNewInitOpen] = useState(false);
  const [newInitTitle, setNewInitTitle] = useState("");
  const [newInitGoal, setNewInitGoal] = useState("");
  const [newInitPlaybookId, setNewInitPlaybookId] = useState("");
  const [newPagePhase, setNewPagePhase] = useState<PhaseId | null>(null);
  const [newPageParentSlug, setNewPageParentSlug] = useState<string | null>(
    null,
  );
  const [newPageTemplateId, setNewPageTemplateId] = useState("");
  const [newPageTitle, setNewPageTitle] = useState("");
  const [newPageSummary, setNewPageSummary] = useState("");
  useWarnBeforeLeaving(
    (newInitOpen && Boolean(newInitTitle || newInitGoal)) ||
      (newPagePhase !== null && Boolean(newPageTitle || newPageSummary)),
  );

  // Theme (system / light / dark)
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() => {
    try {
      const stored = window.localStorage.getItem("atelier-theme");
      return stored === "light" || stored === "dark" ? stored : "system";
    } catch {
      return "system";
    }
  });

  useEffect(() => {
    try {
      if (theme === "system") {
        window.localStorage.removeItem("atelier-theme");
        delete document.documentElement.dataset.theme;
      } else {
        window.localStorage.setItem("atelier-theme", theme);
        document.documentElement.dataset.theme = theme;
      }
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) {
        meta.setAttribute("content", theme === "system" ? "light dark" : theme);
      }
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const cycleTheme = () => {
    setTheme((t) =>
      t === "system" ? "light" : t === "light" ? "dark" : "system",
    );
  };

  const openRightTab = useCallback(
    (tab: "comments" | "inbox" | "self-dev") => {
      setRightTab(tab);
      if (compact) setCompactPanel("collaboration");
      else setRightCollapsed(false);
    },
    [compact, setRightTab, setRightCollapsed],
  );

  const load = useCallback(async () => {
    try {
      const [snap, docs] = await Promise.all([
        fetchSnapshot(),
        fetchDocsExplorer().catch(() => null),
      ]);
      // The user switched while this was loading, and a newer load is on its way.
      if (
        snap.activeInitiativeId !==
        (getShownInitiative() ?? snap.activeInitiativeId)
      )
        return;
      setSnapshot(snap);
      if (docs) setDocsReport(docs);
      setNav((prev) => {
        const fromUrl = parseNavigationUrl(
          window.location.pathname,
          window.location.hash,
        );
        const requested = prev.phase ? prev : fromUrl;
        return resolveNavigationState(requested, snap);
      });
      setError(null);
      setVersionsDiffer(null);
    } catch (err) {
      if (err instanceof VersionsDiffer) {
        setVersionsDiffer(err);
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshValidation = useCallback(async () => {
    setValidating(true);
    try {
      const report = await fetchValidation();
      setValidationReport(report);
    } catch {
      // Keep snapshot validation fallback
    } finally {
      setValidating(false);
    }
  }, []);

  useEffect(() => {
    void load();
    if (isStaticReadOnlyMode()) return;
    // Changes made while the connection was down were missed, so catch up on reconnect.
    let connectedBefore = false;
    let loadedVersion: string | null = null;
    const socket = openSocket("/api/events", (data) => {
      const event = JSON.parse(data) as {
        readonly type: string;
        readonly clientVersion?: string | null;
      };
      if (event.type === "hmr-reload") {
        window.location.reload();
        return;
      }
      if (event.type === "connected") {
        const clientVersion = event.clientVersion ?? null;
        const first = !connectedBefore;
        connectedBefore = true;
        if (!first && clientVersion && clientVersion !== loadedVersion) {
          window.location.reload();
          return;
        }
        loadedVersion = clientVersion;
        if (first) return;
      }
      void load();
    });
    return socket.close;
  }, [load]);

  // Browser back/forward navigation sync
  useEffect(() => {
    const onPopState = () => {
      if (!snapshot) return;
      const fromUrl = parseNavigationUrl(
        window.location.pathname,
        window.location.hash,
      );
      setNav(resolveNavigationState(fromUrl, snapshot));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [snapshot]);

  // Resizable left & right sidebar drag listeners
  useEffect(() => {
    if (!resizingSidebar && !resizingRight) return;
    const onMove = (event: MouseEvent) => {
      if (resizingSidebar) {
        setSidebarWidth(Math.min(480, Math.max(180, event.clientX)));
      }
      if (resizingRight) {
        setRightWidth(
          Math.min(640, Math.max(260, window.innerWidth - event.clientX)),
        );
      }
    };
    const onUp = () => {
      setResizingSidebar(false);
      setResizingRight(false);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [resizingSidebar, resizingRight, setSidebarWidth, setRightWidth]);

  // Global keyboard shortcuts: Cmd/Ctrl+K (search), Cmd/Ctrl+Shift+A (region), Cmd/Ctrl+Shift+F (self-dev freeze)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (!event.shiftKey && key === "k") {
        event.preventDefault();
        setSearchDocPrefix(undefined);
        setSearchOpen((v) => !v);
        return;
      }
      if (event.shiftKey && key === "a") {
        event.preventDefault();
        event.stopPropagation();
        setRegionCaptureOpen((prev) => !prev);
        return;
      }
      if (event.shiftKey && key === "f" && snapshot?.selfDev) {
        event.preventDefault();
        event.stopPropagation();
        setUiFrozen((prev) => {
          const next = !prev;
          if (next) openRightTab("self-dev");
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [snapshot?.selfDev, openRightTab]);

  const navigate = useCallback(
    (view: PhaseViewTarget, phase?: PhaseId, anchor?: string) => {
      setCompactPanel(null);
      if (compact) {
        requestAnimationFrame(() =>
          document
            .getElementById("atelier-main-content")
            ?.focus({ preventScroll: true }),
        );
      }
      setNav((prev) => {
        const next: NavigationState = {
          phase: phase ?? prev.phase,
          view,
          ...(anchor ? { anchor } : {}),
        };
        const url = formatNavigationUrl(next);
        if (window.location.pathname + window.location.hash !== url) {
          window.history.pushState({}, "", url);
        }
        return next;
      });
      if (anchor) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            document.getElementById(anchor)?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
          });
        });
      }
    },
    [compact],
  );

  const focusCommentInSidebar = useCallback(
    (commentId: string) => {
      const found = snapshot?.comments.find((c) => c.id === commentId);
      if (!found) return;
      setActiveCommentId(commentId);
      if (found.status === "resolved") setCommentFilter("all");
      setCommentScope("all");
      const isSelfDev =
        found.target.kind === "ui-element" || found.context?.selfDev === true;
      openRightTab(isSelfDev ? "self-dev" : "comments");
      requestAnimationFrame(() => {
        document
          .getElementById(`comment-card-${commentId}`)
          ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    [snapshot, openRightTab],
  );

  const activePhase =
    nav.phase || snapshot?.config.enabledPhases[0] || "default";

  const activePage = useMemo(() => {
    if (!snapshot || nav.view.kind !== "page") return null;
    const slug = nav.view.slug;
    return snapshot.pages.find((p) => p.slug === slug) ?? null;
  }, [snapshot, nav.view]);

  const activePageTemplate = useMemo(() => {
    if (!snapshot || !activePage) return null;
    return resolveDocumentTemplate(activePage.docType, snapshot.templates);
  }, [snapshot, activePage]);

  if (versionsDiffer && !snapshot) {
    return <UpgradeScreen problem={versionsDiffer} />;
  }

  if (error) {
    return (
      <div className="p-8 text-sm">
        <p style={{ color: "var(--danger-text)" }}>Error: {error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="at-btn-secondary mt-3 px-3 py-1.5 text-xs"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="at-text-muted flex min-h-screen items-center justify-center p-8 font-mono text-xs">
        Loading Atelier workspace…
      </div>
    );
  }

  const readOnly = isStaticReadOnlyMode();
  const enabledPhases = snapshot.config.enabledPhases;
  const playbookViews = resolvePlaybookViews(snapshot.playbook.id);

  // Separate workspace comments vs Self-Dev comments
  const isSelfDevComment = (c: (typeof snapshot.comments)[number]) =>
    c.target.kind === "ui-element" || c.context?.selfDev === true;
  const workspaceComments = snapshot.comments.filter(
    (c) => !isSelfDevComment(c),
  );
  const selfDevComments = snapshot.comments.filter(isSelfDevComment);
  const queuedWorkspaceComments = workspaceComments.filter(
    (c) => c.status === "queued" && c.author === "human",
  );
  const queuedCount = queuedWorkspaceComments.length;
  const unreadInbox = snapshot.inbox.filter((i) => !i.read).length;

  const activeSignals = snapshot.signals.filter(
    (s) => s.status === "pending" || s.status === "acknowledged",
  );
  const latestCompletedSignal =
    [...snapshot.signals]
      .filter((s) => s.status === "completed" && s.completedAt)
      .sort((a, b) =>
        (b.completedAt ?? "").localeCompare(a.completedAt ?? ""),
      )[0] ?? null;

  const commentBelongsToCurrentView = (
    c: (typeof snapshot.comments)[number],
  ) => {
    if (nav.view.kind === "initiative-home") return true;
    if (nav.view.kind === "page") {
      return (
        c.target.id === nav.view.slug ||
        c.target.id.startsWith(`${nav.view.slug}#`) ||
        c.target.textSelection?.pageSlug === nav.view.slug
      );
    }
    return c.phase === activePhase;
  };

  const commentNeedle = commentSearch.trim().toLowerCase();
  const visibleWorkspaceComments = workspaceComments.filter((c) => {
    if (commentFilter === "active" && c.status === "resolved") return false;
    if (commentFilter === "resolved" && c.status !== "resolved") return false;
    if (commentScope === "current" && !commentBelongsToCurrentView(c)) {
      return false;
    }
    if (commentNeedle) {
      const hay = [
        c.body,
        c.target.label ?? "",
        c.target.id,
        c.target.textSelection?.quote ?? "",
        c.target.textSelection?.pageSlug ?? "",
        c.context?.targetExcerpt ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(commentNeedle)) return false;
    }
    return true;
  });

  const settledCount = snapshot.pages.filter(
    (p) => snapshot.iterationStates[p.slug] === "settled",
  ).length;

  const togglePhase = async (phase: PhaseId) => {
    const has = enabledPhases.includes(phase);
    const next = has
      ? enabledPhases.filter((p) => p !== phase)
      : [...enabledPhases, phase];
    await patchConfig({ enabledPhases: next });
    if (!has) {
      navigate({ kind: "phase-cover", phase }, phase);
    }
    await load();
  };

  const switchInitiative = (id: string) => {
    navigate({ kind: "initiative-home" });
    if (id === snapshot.activeInitiativeId) return;
    void activateInitiative(id).then(() => load());
  };

  const openElsewhere =
    snapshot.openInitiativeId !== snapshot.activeInitiativeId &&
    snapshot.openInitiativeId !== dismissedInitiativeId
      ? snapshot.initiatives.find((i) => i.id === snapshot.openInitiativeId)
      : undefined;

  const submitComment = async (immediate: boolean) => {
    if (!commentBody.trim()) return;
    const target: CommentTarget =
      commentTarget ??
      (activePage
        ? { kind: "page", id: activePage.slug, label: activePage.title }
        : nav.view.kind === "agents"
          ? { kind: "view", id: "agents", label: "Agents" }
          : {
              kind: "page",
              id: activePhase,
              label: phaseLabelOf(snapshot, activePhase),
            });
    await postComment({
      phase: activePhase,
      target,
      body: commentBody.trim(),
      immediate,
      signalTarget: "workspace",
      ...(commentAgent ? { agent: commentAgent } : {}),
      context: {
        phase: activePhase,
        selfDev: false,
        urlPath: window.location.pathname,
        ...(target.region?.textExcerpt
          ? { targetExcerpt: target.region.textExcerpt }
          : {}),
        viewport: { width: window.innerWidth, height: window.innerHeight },
      },
    });
    setCommentBody("");
    setCommentAgent("");
    if (commentTarget?.kind === "screen-region") {
      setCommentTarget(null);
    }
    await load();
  };

  const selectTargetForComment = (target: CommentTarget) => {
    setCommentTarget(target);
    setActiveCommentId(null);
    openRightTab("comments");
    requestAnimationFrame(() => {
      commentTextareaRef.current?.focus();
    });
  };

  const locateCommentOnPage = (comment: (typeof snapshot.comments)[number]) => {
    setActiveCommentId(comment.id);
    const t = comment.target;
    if (t.kind === "text-selection" && t.textSelection?.pageSlug) {
      navigate({ kind: "page", slug: t.textSelection.pageSlug }, comment.phase);
    } else if (t.kind === "page") {
      const targetPage = snapshot.pages.find((p) => p.slug === t.id);
      if (targetPage) {
        navigate({ kind: "page", slug: targetPage.slug }, targetPage.phase);
      } else {
        navigate({ kind: "phase-cover", phase: comment.phase }, comment.phase);
      }
    } else if (t.kind === "section") {
      const [slug] = t.id.split("#");
      if (slug) navigate({ kind: "page", slug }, comment.phase);
    } else {
      const matchingView = listRegisteredSidebarViews().find(
        (v) =>
          t.kind === v.id ||
          (v.collection !== undefined &&
            (t.kind === v.collection ||
              t.kind.startsWith(`${v.collection}-`) ||
              v.collection.startsWith(t.kind))),
      );
      if (matchingView) {
        navigate(
          { kind: "sidebar-view", viewId: matchingView.id },
          comment.phase,
        );
      }
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (t.kind === "text-selection") {
          const mark = document.querySelector<HTMLElement>(
            `mark[data-comment-id="${CSS.escape(comment.id)}"]`,
          );
          if (mark) {
            mark.scrollIntoView({ behavior: "smooth", block: "center" });
            return;
          }
        }
        resolveTargetElement(t)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      });
    });
  };

  const handleMovePage = (input: {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly parentSlug?: string | null;
    readonly position: number;
  }) => {
    const siblings = snapshot.pages
      .filter(
        (p) =>
          p.slug !== input.slug &&
          p.phase === input.phase &&
          (p.parentSlug ?? null) === (input.parentSlug ?? null),
      )
      .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));

    let order: number;
    if (siblings.length === 0) {
      order = 10;
    } else if (input.position <= 0) {
      order = (siblings[0]?.order ?? 10) - 10;
    } else if (input.position >= siblings.length) {
      order = (siblings[siblings.length - 1]?.order ?? 10) + 10;
    } else {
      const prev = siblings[input.position - 1]?.order ?? 0;
      const next = siblings[input.position]?.order ?? prev + 20;
      order = (prev + next) / 2;
    }

    void movePage({
      slug: input.slug,
      phase: input.phase,
      parentSlug: input.parentSlug ?? null,
      order,
    }).then(() => load());
  };

  const handleStartInitiative = async () => {
    if (!newInitTitle.trim()) return;
    await createInitiative({
      title: newInitTitle.trim(),
      ...(newInitGoal.trim() ? { goal: newInitGoal.trim() } : {}),
      playbookId: newInitPlaybookId || snapshot.playbook.id,
    });
    setNewInitTitle("");
    setNewInitGoal("");
    setNewInitOpen(false);
    navigate({ kind: "initiative-home" });
    await load();
  };

  const renderEmbeddedBlock = (block: TemplateBlockKind) => {
    if (!activePage || !activePageTemplate) return null;
    const BlockComponent = resolveCustomBlock(block);
    if (!BlockComponent) return null;
    return (
      <BlockComponent
        key={`${activePage.slug}:${block}`}
        blockId={block}
        page={activePage}
        template={activePageTemplate}
        snapshot={snapshot}
        comments={snapshot.comments}
        onSelectTarget={selectTargetForComment}
        onFocusComment={focusCommentInSidebar}
        onNavigatePage={(slug) => {
          const target = snapshot.pages.find((p) => p.slug === slug);
          if (target) {
            navigate({ kind: "page", slug: target.slug }, target.phase);
          }
        }}
        onNavigateView={openView}
        onReload={() => void load()}
      />
    );
  };

  const openView = (viewId: string, anchor?: string) =>
    navigate({ kind: "sidebar-view", viewId }, activePhase, anchor);

  const handleSelectSearchHit = (hit: SearchHit) => {
    setSearchOpen(false);
    if (hit.kind === "doc" && hit.docRelPath) {
      navigate(
        { kind: "docs", docPath: hit.docRelPath },
        activePhase,
        hit.anchorId,
      );
    } else if (hit.kind === "page" && hit.pageSlug) {
      navigate({ kind: "page", slug: hit.pageSlug }, hit.phase, hit.anchorId);
    } else if (hit.kind === "iteration" && hit.anchorId) {
      const [iterId, slug] = hit.anchorId.split(":");
      navigate({
        kind: "archive",
        ...(iterId ? { iterationId: iterId } : {}),
        ...(slug ? { pageSlug: slug } : {}),
      });
    } else if (hit.artifactSection) {
      navigate(
        { kind: "sidebar-view", viewId: hit.artifactSection },
        hit.phase,
        hit.anchorId,
      );
    }
  };

  const activeValidation = validationReport ?? snapshot.validation;
  const valErrors = activeValidation?.summary.errorCount ?? 0;
  const valWarnings = activeValidation?.summary.warningCount ?? 0;

  return (
    <div
      className="at-page flex h-dvh flex-col overflow-hidden"
      data-atelier-component="app-shell"
    >
      {/* On top of the rest, so that text that was not sent yet is still there afterwards. */}
      {versionsDiffer && <UpgradeScreen problem={versionsDiffer} />}
      {/* biome-ignore lint/a11y/useValidAnchor: Navigate to the main landmark without changing the workspace route hash. */}
      <a
        href="#atelier-main-content"
        className="at-surface sr-only border px-3 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50"
        onClick={(event) => {
          const main = document.getElementById("atelier-main-content");
          if (main) {
            event.preventDefault();
            setCompactPanel(null);
            requestAnimationFrame(() => main.focus());
          }
        }}
      >
        Skip to main content
      </a>
      {/* Top Bar */}
      <header
        className="at-surface z-30 shrink-0 border-b"
        data-atelier-component="header"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              aria-controls="atelier-navigation"
              aria-expanded={
                compact ? compactPanel === "navigation" : !sidebarCollapsed
              }
              onClick={() => {
                if (compact)
                  setCompactPanel((panel) =>
                    panel === "navigation" ? null : "navigation",
                  );
                else setSidebarCollapsed((c) => !c);
              }}
              title={
                (compact ? compactPanel !== "navigation" : sidebarCollapsed)
                  ? "Expand sidebar"
                  : "Collapse sidebar"
              }
              aria-label={
                (compact ? compactPanel !== "navigation" : sidebarCollapsed)
                  ? "Expand sidebar"
                  : "Collapse sidebar"
              }
              className="at-btn-secondary flex h-8 w-8 shrink-0 items-center justify-center"
            >
              {(compact ? compactPanel !== "navigation" : sidebarCollapsed) ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
            <div className="at-btn-primary flex h-8 w-8 shrink-0 items-center justify-center">
              <Layers className="h-4 w-4" />
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold tracking-tight">Atelier</h1>
              <span className="at-text-muted text-xs">/</span>
              <button
                type="button"
                onClick={() => navigate({ kind: "initiative-home" })}
                className="truncate text-xs font-semibold hover:underline"
              >
                {snapshot.config.title}
              </button>
              {snapshot.selfDev && (
                <span
                  className="border px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  Self-Dev
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSearchDocPrefix(undefined);
                setSearchOpen(true);
              }}
              title="Search docs and workspace (⌘K)"
              className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <Search className="h-3.5 w-3.5" />
              Search
              <kbd className="at-subtle border px-1 py-0.5 font-mono text-[10px] font-medium">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              data-atelier-component="header-validation-action"
              onClick={() => setValidationOpen(true)}
              title={
                valErrors > 0
                  ? `${valErrors} error(s), ${valWarnings} warning(s)`
                  : valWarnings > 0
                    ? `${valWarnings} warning(s)`
                    : "All pages, links, and records validated cleanly"
              }
              className="inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
              style={
                valErrors > 0
                  ? {
                      backgroundColor: "var(--danger-subtle)",
                      borderColor: "var(--danger-border)",
                      color: "var(--danger-text)",
                    }
                  : valWarnings > 0
                    ? {
                        backgroundColor: "var(--warn-subtle)",
                        borderColor: "var(--warn-border)",
                        color: "var(--warn-text)",
                      }
                    : {
                        backgroundColor: "var(--positive-subtle)",
                        borderColor: "var(--positive-border)",
                        color: "var(--positive-text)",
                      }
              }
            >
              {valErrors > 0 || valWarnings > 0 ? (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {valErrors > 0
                  ? `${valErrors} Integrity ${valErrors === 1 ? "Error" : "Errors"}`
                  : valWarnings > 0
                    ? `${valWarnings} ${valWarnings === 1 ? "Warning" : "Warnings"}`
                    : "Valid"}
              </span>
            </button>

            {snapshot.drift && snapshot.drift.driftedCount > 0 && (
              <button
                type="button"
                data-atelier-component="header-drift-action"
                onClick={() => {
                  const drifted = snapshot.drift.nodes.filter((n) => n.drifted);
                  setAlignPreview({
                    targetLabel: "Initiative",
                    phase: activePhase,
                    targetId: "initiative-drift",
                    driftedPages: drifted,
                  });
                }}
                title={`${snapshot.drift.driftedCount} page(s) or record(s) drifted`}
                className="inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{snapshot.drift.driftedCount} Drifted · Align</span>
              </button>
            )}

            {!readOnly && settledCount > 0 && (
              <button
                type="button"
                data-atelier-component="header-close-iteration"
                onClick={() =>
                  setPendingConfirm({
                    title: `Close Iteration (${settledCount} settled page${settledCount === 1 ? "" : "s"})?`,
                    description:
                      "Archives all Settled pages into Iterations / History with a lossless phase-by-phase breakdown and clears them from active phases. Open and Aligned pages stay untouched.",
                    confirmLabel: "Close Iteration",
                    onConfirm: async () => {
                      await closeIteration();
                      await load();
                    },
                  })
                }
                className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
              >
                Close Iteration ({settledCount})
              </button>
            )}

            <button
              type="button"
              aria-controls="atelier-collaboration"
              aria-expanded={
                compact ? compactPanel === "collaboration" : !rightCollapsed
              }
              onClick={() => {
                if (compact)
                  setCompactPanel((panel) =>
                    panel === "collaboration" ? null : "collaboration",
                  );
                else setRightCollapsed((c) => !c);
              }}
              title={
                (compact ? compactPanel !== "collaboration" : rightCollapsed)
                  ? "Expand right panel"
                  : "Collapse right panel"
              }
              aria-label={
                (compact ? compactPanel !== "collaboration" : rightCollapsed)
                  ? "Expand right panel"
                  : "Collapse right panel"
              }
              className="at-btn-secondary flex h-8 w-8 shrink-0 items-center justify-center"
            >
              {(compact ? compactPanel !== "collaboration" : rightCollapsed) ? (
                <PanelRightOpen className="h-4 w-4" />
              ) : (
                <PanelRightClose className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      {snapshot.config.playbookId !== snapshot.playbook.id && (
        <p role="alert" className="at-border-subtle border-b px-4 py-2 text-xs">
          The Playbook "{snapshot.config.playbookId}" is not loaded, so you can
          read this initiative but not change it. Fix the extension that
          provides it, then restart Atelier.
        </p>
      )}
      {openElsewhere && !readOnly && (
        <div
          role="status"
          className="at-border-subtle flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs"
          data-atelier-component="open-elsewhere"
        >
          <span>
            "{openElsewhere.title}" was opened somewhere else. This tab still
            shows "{snapshot.config.title}".
          </span>
          <button
            type="button"
            className="at-btn-secondary px-2 py-1 font-semibold"
            onClick={() => switchInitiative(openElsewhere.id)}
          >
            Switch
          </button>
          <button
            type="button"
            className="at-btn-secondary px-2 py-1"
            onClick={() => setDismissedInitiativeId(openElsewhere.id)}
          >
            Stay here
          </button>
        </div>
      )}

      {/* Live Agent Activity Bar */}
      <AgentActivityBar
        activeSignals={activeSignals}
        latestCompleted={latestCompletedSignal}
        snapshot={snapshot}
        {...(playbookViews?.formatSignalLabel
          ? { formatSignalLabel: playbookViews.formatSignalLabel }
          : {})}
        onCancelled={() => void load()}
      />

      {/* Main 3-Pane Resizable Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Resizable Sidebar */}
        <aside
          id="atelier-navigation"
          hidden={compact && compactPanel !== "navigation"}
          aria-label="Workspace navigation"
          data-atelier-component="sidebar"
          style={{
            width: compact ? "100%" : sidebarCollapsed ? 52 : sidebarWidth,
          }}
          className="at-surface relative flex min-h-0 shrink-0 flex-col overflow-hidden border-r select-none"
        >
          <PhaseOutline
            snapshot={snapshot}
            activePhase={activePhase}
            activeView={nav.view}
            docsReport={docsReport}
            collapsed={sidebarCollapsed}
            onSelectView={(v, ph) => navigate(v, ph)}
            onNewPage={(phase, parentSlug) => {
              const phaseMatch = snapshot.templates.find(
                (t) => t.defaultPhase === phase,
              );
              setNewPagePhase(phase);
              setNewPageParentSlug(parentSlug ?? null);
              setNewPageTemplateId(phaseMatch?.id ?? "");
              setNewPageTitle("");
              setNewPageSummary("");
            }}
            onEnablePhase={(phase) => void togglePhase(phase)}
            onRemovePhase={(phase) => {
              setPendingConfirm({
                title: `Remove "${phaseLabelOf(snapshot, phase)}"?`,
                description:
                  "This hides the optional phase from the initiative tree. Its documents remain on disk and you can re-enable the phase anytime.",
                confirmLabel: "Remove Phase",
                onConfirm: async () => {
                  await togglePhase(phase);
                },
              });
            }}
            onDeletePage={(slug) => {
              const target = snapshot.pages.find((p) => p.slug === slug);
              setPendingConfirm({
                title: `Delete "${target?.title ?? slug}"?`,
                description:
                  "This permanently deletes the page file. To archive completed work with full history, use Close Iteration instead.",
                confirmLabel: "Delete Page",
                onConfirm: async () => {
                  await deletePage(slug);
                  if (nav.view.kind === "page" && nav.view.slug === slug) {
                    navigate({ kind: "initiative-home" });
                  }
                  await load();
                },
              });
            }}
            onMovePage={handleMovePage}
            {...(playbookViews?.contextActions
              ? {
                  getContextActions: (scope) =>
                    playbookViews.contextActions?.({
                      scope,
                      snapshot,
                      onReload: () => void load(),
                      openDialog: (render) => setPlaybookDialog(() => render),
                    }) ?? [],
                }
              : {})}
            onAlignPhase={(phase) => {
              const label = phaseLabelOf(snapshot, phase);
              const driftedPages = snapshot.drift.nodes.filter(
                (n) => n.kind === "page" && n.phase === phase && n.drifted,
              );
              setAlignPreview({
                targetLabel: label,
                phase,
                targetId: phase,
                driftedPages,
              });
            }}
            onAlignPage={(slug) => {
              const page = snapshot.pages.find((p) => p.slug === slug);
              if (!page) return;
              const driftedPages = snapshot.drift.nodes.filter(
                (n) => n.id === `page:${slug}` && n.drifted,
              );
              setAlignPreview({
                targetLabel: page.title,
                phase: page.phase,
                targetId: page.slug,
                driftedPages,
              });
            }}
            onBatchMerge={(pages) => {
              const first = snapshot.pages.find((p) => p.slug === pages[0]);
              setPendingConfirm({
                title: `Merge ${pages.length} pages?`,
                description: `The agent will synthesize and deduplicate the ${pages.length} selected pages into "${first?.title ?? pages[0]}", repoint incoming page links, delete the merged-away pages, and run atelier validate.`,
                primaryLabel: `Merge ${pages.length} Pages`,
                choosesAgent: true,
                onPrimary: async (agent) => {
                  await emitSignal({
                    mode: "single",
                    signalTarget: "workspace",
                    items: [
                      {
                        action: "update-downstream",
                        ...(agent ? { agent } : {}),
                        phase: first?.phase ?? activePhase,
                        target: {
                          kind: "page",
                          id: pages[0] ?? "merge",
                          label: first?.title ?? pages[0] ?? "Merge pages",
                        },
                        message: `Synthesize and merge pages [${pages.join(", ")}] into "${pages[0]}", repoint incoming page links, delete merged-away pages, and run atelier validate --strict.`,
                        metadata: { mergeSlugs: pages },
                      },
                    ],
                  });
                  await load();
                },
                confirmLabel: "Cancel",
                onConfirm: () => {},
              });
            }}
            onBatchDelete={({ pages, phases }) => {
              const parts: string[] = [];
              if (pages.length > 0) {
                parts.push(
                  `${pages.length} document${pages.length === 1 ? "" : "s"}`,
                );
              }
              if (phases.length > 0) {
                parts.push(
                  `${phases.length} optional phase${phases.length === 1 ? "" : "s"}`,
                );
              }
              setPendingConfirm({
                title: `Delete ${parts.join(" and ")}?`,
                description:
                  pages.length > 0
                    ? "This permanently deletes the selected page files. To archive completed work with full history, use Close Iteration instead."
                    : "Selected optional phases will be hidden from this initiative (and can be re-enabled anytime).",
                confirmLabel: `Delete (${pages.length + phases.length})`,
                onConfirm: async () => {
                  for (const slug of pages) {
                    await deletePage(slug);
                  }
                  if (phases.length > 0) {
                    const phaseSet = new Set(phases);
                    await patchConfig({
                      enabledPhases: enabledPhases.filter(
                        (p) => !phaseSet.has(p),
                      ),
                    });
                  }
                  await load();
                },
              });
            }}
            onSwitchInitiative={switchInitiative}
            onCreateInitiative={() => {
              setNewInitPlaybookId(snapshot.playbook.id);
              setNewInitOpen(true);
            }}
            onDeleteInitiative={(id) => {
              const target = snapshot.initiatives.find((i) => i.id === id);
              setPendingConfirm({
                title: `Delete initiative "${target?.title ?? id}"?`,
                description:
                  "This permanently deletes the entire initiative and all of its documents, records, and comments. This cannot be undone.",
                confirmLabel: "Delete Initiative",
                onConfirm: async () => {
                  await deleteInitiative(id);
                  navigate({ kind: "initiative-home" });
                  await load();
                },
              });
            }}
          />

          {/* Sidebar Footer: Theme + Pending Signals */}
          <div
            className="at-border-subtle shrink-0 border-t p-2.5"
            data-atelier-component="sidebar-footer"
          >
            <div
              className={`flex items-center gap-1.5 ${sidebarCollapsed ? "flex-col" : ""}`}
            >
              <button
                type="button"
                onClick={cycleTheme}
                title={`Theme: ${theme} (click to switch)`}
                className={`at-btn-secondary flex items-center gap-1.5 py-1.5 text-xs font-semibold ${
                  sidebarCollapsed
                    ? "w-full justify-center px-1"
                    : "flex-1 justify-between px-2.5"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {theme === "dark" ? (
                    <Moon className="h-3.5 w-3.5" />
                  ) : theme === "light" ? (
                    <Sun className="h-3.5 w-3.5" />
                  ) : (
                    <Monitor className="h-3.5 w-3.5" />
                  )}
                  {!sidebarCollapsed && <span>Theme</span>}
                </span>
                {!sidebarCollapsed && (
                  <span className="at-text-muted capitalize">{theme}</span>
                )}
              </button>
              {!sidebarCollapsed && activeSignals.length > 0 && (
                <span
                  title="Active agent signals"
                  className="border px-2 py-1.5 font-mono text-[10px] font-semibold"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  {activeSignals.length} active
                </span>
              )}
            </div>
          </div>

          {/* Left Sidebar Resize Handle */}
          {!compact && !sidebarCollapsed && (
            // biome-ignore lint/a11y/useSemanticElements: vertical drag handle uses div separator
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onMouseDown={() => setResizingSidebar(true)}
              className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-sky-500/40"
            />
          )}
        </aside>

        {/* Center Content Surface */}
        <main
          id="atelier-main-content"
          hidden={compact && compactPanel !== null}
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-6"
        >
          {nav.view.kind !== "initiative-home" && (
            <nav
              aria-label="Breadcrumb"
              data-atelier-component="breadcrumb"
              className="mx-auto mb-4 flex max-w-5xl flex-wrap items-center gap-1.5 text-xs"
            >
              <button
                type="button"
                onClick={() => navigate({ kind: "initiative-home" })}
                className="at-text-muted hover:underline"
              >
                {snapshot.config.title}
              </button>
              <ChevronRight className="at-text-muted h-3 w-3 shrink-0" />
              {nav.view.kind === "phase-cover" && (
                <span className="font-semibold">
                  {phaseLabelOf(snapshot, nav.view.phase)}
                </span>
              )}
              {nav.view.kind === "page" && activePage && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        { kind: "phase-cover", phase: activePage.phase },
                        activePage.phase,
                      )
                    }
                    className="at-text-muted hover:underline"
                  >
                    {phaseLabelOf(snapshot, activePage.phase)}
                  </button>
                  <ChevronRight className="at-text-muted h-3 w-3 shrink-0" />
                  <span className="font-semibold">{activePage.title}</span>
                </>
              )}
              {nav.view.kind === "sidebar-view" && (
                <span className="font-semibold">
                  {resolveSidebarView(nav.view.viewId)?.label ??
                    nav.view.viewId}
                </span>
              )}
              {nav.view.kind === "impact" && (
                <span className="font-semibold">Atelier Impact</span>
              )}
              {nav.view.kind === "agents" &&
                (nav.view.instanceId ||
                nav.view.taskId ||
                (nav.view.roleId && !nav.view.section) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => navigate({ kind: "agents" })}
                      className="at-text-muted hover:underline"
                    >
                      Agents
                    </button>
                    <ChevronRight className="at-text-muted h-3 w-3 shrink-0" />
                    <span className="font-semibold">
                      {nav.view.instanceId ??
                        (nav.view.taskId ? "Task" : nav.view.roleId)}
                    </span>
                  </>
                ) : (
                  <span className="font-semibold">Agents</span>
                ))}
              {nav.view.kind === "archive" && (
                <span className="font-semibold">Iterations / History</span>
              )}
              {nav.view.kind === "docs" && (
                <span className="font-semibold">Documentation</span>
              )}
            </nav>
          )}

          {nav.view.kind === "initiative-home" &&
            (() => {
              const InitiativeHomeView = playbookViews?.initiativeHome;
              if (InitiativeHomeView) {
                return (
                  <InitiativeHomeView
                    key={`home:${snapshot.playbook.id}:${snapshot.activeInitiativeId}`}
                    snapshot={snapshot}
                    onOpenPhase={(ph) =>
                      navigate({ kind: "phase-cover", phase: ph }, ph)
                    }
                    onOpenPage={(slug) => {
                      const p = snapshot.pages.find((x) => x.slug === slug);
                      if (p) navigate({ kind: "page", slug }, p.phase);
                    }}
                    onOpenView={(viewId) =>
                      navigate({ kind: "sidebar-view", viewId }, activePhase)
                    }
                    onOpenImpact={() => navigate({ kind: "impact" })}
                    onOpenArchive={() => navigate({ kind: "archive" })}
                    onReload={() => void load()}
                  />
                );
              }
              return (
                <FallbackInitiativeHome
                  snapshot={snapshot}
                  onOpenPhase={(ph) =>
                    navigate({ kind: "phase-cover", phase: ph }, ph)
                  }
                  onOpenPage={(slug) => {
                    const p = snapshot.pages.find((x) => x.slug === slug);
                    if (p) navigate({ kind: "page", slug }, p.phase);
                  }}
                />
              );
            })()}

          {nav.view.kind === "phase-cover" &&
            (() => {
              const phaseId = nav.view.phase;
              const targetPhase = snapshot.playbook.phases.find(
                (p) => p.id === phaseId,
              );
              if (!targetPhase) return null;
              const PhaseCoverView = playbookViews?.phaseCover;
              if (PhaseCoverView) {
                return (
                  <PhaseCoverView
                    key={`phase:${snapshot.playbook.id}:${targetPhase.id}`}
                    phase={targetPhase}
                    snapshot={snapshot}
                    pages={snapshot.pages.filter(
                      (p) => p.phase === targetPhase.id,
                    )}
                    onOpenPage={(slug) =>
                      navigate({ kind: "page", slug }, targetPhase.id)
                    }
                    onNewPage={() => {
                      const phaseMatch = snapshot.templates.find(
                        (t) => t.defaultPhase === targetPhase.id,
                      );
                      setNewPagePhase(targetPhase.id);
                      setNewPageTemplateId(phaseMatch?.id ?? "");
                      setNewPageTitle("");
                      setNewPageSummary("");
                    }}
                    onOpenView={(viewId) =>
                      navigate({ kind: "sidebar-view", viewId }, targetPhase.id)
                    }
                    onReload={() => void load()}
                  />
                );
              }
              return (
                <FallbackPhaseCover
                  snapshot={snapshot}
                  phaseId={targetPhase.id}
                  onOpenPage={(slug) =>
                    navigate({ kind: "page", slug }, targetPhase.id)
                  }
                />
              );
            })()}

          {nav.view.kind === "page" &&
            activePage &&
            activePageTemplate &&
            (() => {
              const activeIterState = snapshot.iterationStates[activePage.slug];
              const activeDriftNode = snapshot.drift.nodes.find(
                (n) => n.id === `page:${activePage.slug}`,
              );
              return (
                <div className="mx-auto max-w-4xl pb-12">
                  <DocumentCard
                    key={activePage.slug}
                    page={activePage}
                    {...(activeIterState
                      ? { iterationState: activeIterState }
                      : {})}
                    template={activePageTemplate}
                    onOpenView={openView}
                    onReload={() => void load()}
                    snapshot={snapshot}
                    comments={snapshot.comments}
                    {...(activeDriftNode ? { driftNode: activeDriftNode } : {})}
                    validationIssues={snapshot.validation.issues.filter(
                      (i) => i.artifactId === `page:${activePage.slug}`,
                    )}
                    activeSignals={activeSignals}
                    onSelectTarget={selectTargetForComment}
                    onFocusComment={focusCommentInSidebar}
                    onNavigatePage={(slug) => {
                      const target = snapshot.pages.find(
                        (p) => p.slug === slug,
                      );
                      if (target) {
                        navigate(
                          { kind: "page", slug: target.slug },
                          target.phase,
                        );
                      }
                    }}
                    onDeleted={() => {
                      navigate({ kind: "initiative-home" });
                      void load();
                    }}
                    renderEmbeddedBlock={renderEmbeddedBlock}
                  />
                </div>
              );
            })()}

          {nav.view.kind === "sidebar-view" &&
            (() => {
              const spec = resolveSidebarView(nav.view.viewId);
              if (!spec) {
                return (
                  <div className="at-subtle mx-auto max-w-3xl border p-6 text-xs">
                    No Playbook view registered for{" "}
                    <code>{nav.view.viewId}</code>.
                  </div>
                );
              }
              const SidebarViewComponent = spec.render;
              return (
                <SidebarViewComponent
                  key={`view:${spec.id}`}
                  viewId={spec.id}
                  snapshot={snapshot}
                  records={
                    spec.collection
                      ? (snapshot.records[spec.collection] ?? [])
                      : []
                  }
                  comments={snapshot.comments}
                  onSelectTarget={selectTargetForComment}
                  onFocusComment={focusCommentInSidebar}
                  onNavigatePage={(slug) => {
                    const p = snapshot.pages.find((x) => x.slug === slug);
                    if (p) navigate({ kind: "page", slug }, p.phase);
                  }}
                  onReload={() => void load()}
                />
              );
            })()}

          {nav.view.kind === "docs" && docsReport && (
            <DocsView
              report={docsReport}
              {...(nav.view.docPath ? { activeDocPath: nav.view.docPath } : {})}
              onSelectDoc={(docPath, headingId) =>
                navigate({ kind: "docs", docPath }, activePhase, headingId)
              }
              onOpenSearch={(docPrefix) => {
                setSearchDocPrefix(docPrefix);
                setSearchOpen(true);
              }}
            />
          )}

          {nav.view.kind === "impact" &&
            (() => {
              const ImpactView = playbookViews?.impactView;
              if (ImpactView) {
                return (
                  <ImpactView
                    key={`impact:${snapshot.playbook.id}:${snapshot.activeInitiativeId}`}
                    report={snapshot.impactReport}
                    snapshot={snapshot}
                    onReload={() => void load()}
                  />
                );
              }
              return (
                <ImpactReportView
                  initiativeTitle={snapshot.config.title}
                  report={snapshot.impactReport}
                  playbook={snapshot.playbook}
                  snapshot={snapshot}
                  onSaved={() => void load()}
                />
              );
            })()}

          {nav.view.kind === "agents" && !readOnly && (
            <AgentsView
              view={nav.view}
              snapshot={snapshot}
              onNavigate={(view) => navigate(view)}
            />
          )}

          {nav.view.kind === "archive" && (
            <IterationsHistoryView
              iterations={snapshot.iterations}
              records={snapshot.records}
              playbook={snapshot.playbook}
              snapshot={snapshot}
              {...(nav.view.iterationId
                ? { selectedIterationId: nav.view.iterationId }
                : {})}
              {...(nav.view.archivePhase
                ? { selectedArchivePhase: nav.view.archivePhase }
                : {})}
              {...(nav.view.pageSlug
                ? { selectedPageSlug: nav.view.pageSlug }
                : {})}
              onNavigate={(iterationId, pageSlug, archivePhase) =>
                navigate({
                  kind: "archive",
                  ...(iterationId ? { iterationId } : {}),
                  ...(archivePhase ? { archivePhase } : {}),
                  ...(pageSlug ? { pageSlug } : {}),
                })
              }
              settledCount={settledCount}
              onCloseIteration={() => {
                void closeIteration().then(() => load());
              }}
            />
          )}
        </main>

        {/* Right Resizable Sidebar: Comments, Inbox, Self-Dev (Core) */}
        <aside
          id="atelier-collaboration"
          hidden={compact && compactPanel !== "collaboration"}
          aria-label="Workspace collaboration"
          data-atelier-component="right-sidebar"
          style={{ width: compact ? "100%" : rightCollapsed ? 52 : rightWidth }}
          className="at-surface relative flex min-h-0 shrink-0 flex-col overflow-hidden border-l text-xs"
        >
          {!compact && !rightCollapsed && (
            // biome-ignore lint/a11y/useSemanticElements: vertical drag handle uses div separator
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize right panel"
              onMouseDown={() => setResizingRight(true)}
              className="absolute top-0 bottom-0 left-0 z-10 w-1.5 cursor-col-resize hover:bg-sky-500/40"
            />
          )}

          {rightCollapsed ? (
            <div className="flex flex-col items-center gap-2 py-3">
              <button
                type="button"
                title="Comments"
                onClick={() => openRightTab("comments")}
                className={`relative flex h-8 w-8 items-center justify-center ${
                  rightTab === "comments"
                    ? "at-btn-primary"
                    : "at-btn-secondary"
                }`}
              >
                <MessageSquare className="h-4 w-4" />
                {queuedCount > 0 && (
                  <span
                    className="absolute -top-1 -right-1 px-1 text-[9px] font-bold text-white"
                    style={{ backgroundColor: "var(--accent-bg)" }}
                  >
                    {queuedCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                title="Inbox"
                onClick={() => openRightTab("inbox")}
                className={`relative flex h-8 w-8 items-center justify-center ${
                  rightTab === "inbox" ? "at-btn-primary" : "at-btn-secondary"
                }`}
              >
                <Bell className="h-4 w-4" />
                {unreadInbox > 0 && (
                  <span
                    className="absolute -top-1 -right-1 px-1 text-[9px] font-bold text-white"
                    style={{ backgroundColor: "var(--accent-bg)" }}
                  >
                    {unreadInbox}
                  </span>
                )}
              </button>
              {snapshot.selfDev && (
                <button
                  type="button"
                  title="Self-Dev Inspector"
                  onClick={() => openRightTab("self-dev")}
                  className={`flex h-8 w-8 items-center justify-center ${
                    rightTab === "self-dev"
                      ? "at-btn-primary"
                      : "at-btn-secondary"
                  }`}
                >
                  <Crosshair className="h-4 w-4" />
                </button>
              )}
            </div>
          ) : (
            <>
              <div
                className={`at-border-subtle grid h-10 shrink-0 border-b ${
                  snapshot.selfDev ? "grid-cols-3" : "grid-cols-2"
                }`}
                data-atelier-component="right-sidebar-tabs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setRightTab("comments");
                    setUiFrozen(false);
                  }}
                  style={
                    rightTab === "comments"
                      ? {
                          backgroundColor: "var(--bg-subtle)",
                          color: "var(--text-default)",
                          boxShadow: "inset 0 -2px 0 var(--accent-bg)",
                        }
                      : undefined
                  }
                  className={`flex h-full min-w-0 items-center justify-center gap-1.5 px-2 text-xs whitespace-nowrap transition ${
                    rightTab === "comments"
                      ? "font-semibold"
                      : "at-text-muted font-medium hover:opacity-85"
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Comments</span>
                  {queuedCount > 0 && (
                    <span className="shrink-0 font-mono text-[10px] opacity-80">
                      {queuedCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRightTab("inbox");
                    setUiFrozen(false);
                  }}
                  style={
                    rightTab === "inbox"
                      ? {
                          backgroundColor: "var(--bg-subtle)",
                          color: "var(--text-default)",
                          boxShadow: "inset 0 -2px 0 var(--accent-bg)",
                        }
                      : undefined
                  }
                  className={`at-border-subtle flex h-full min-w-0 items-center justify-center gap-1.5 border-l px-2 text-xs whitespace-nowrap transition ${
                    rightTab === "inbox"
                      ? "font-semibold"
                      : "at-text-muted font-medium hover:opacity-85"
                  }`}
                >
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">Inbox</span>
                  {unreadInbox > 0 && (
                    <span className="shrink-0 font-mono text-[10px] opacity-80">
                      {unreadInbox}
                    </span>
                  )}
                </button>
                {snapshot.selfDev && (
                  <button
                    type="button"
                    onClick={() => setRightTab("self-dev")}
                    style={
                      rightTab === "self-dev"
                        ? {
                            backgroundColor: "var(--bg-subtle)",
                            color: "var(--text-default)",
                            boxShadow: "inset 0 -2px 0 var(--accent-bg)",
                          }
                        : undefined
                    }
                    className={`at-border-subtle flex h-full min-w-0 items-center justify-center gap-1.5 border-l px-2 text-xs whitespace-nowrap transition ${
                      rightTab === "self-dev"
                        ? "font-semibold"
                        : "at-text-muted font-medium hover:opacity-85"
                    }`}
                  >
                    <Crosshair className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Self-Dev</span>
                  </button>
                )}
              </div>

              {/* Comments Tab */}
              {rightTab === "comments" && (
                <div
                  className="min-h-0 flex-1 overflow-y-auto p-4"
                  data-atelier-component="comment-composer"
                >
                  {!readOnly && (
                    <>
                      <div
                        className="flex items-center justify-between gap-2 border px-2.5 py-1.5 text-xs"
                        style={
                          commentTarget
                            ? {
                                backgroundColor: "var(--warn-subtle)",
                                borderColor: "var(--warn-border)",
                                color: "var(--warn-text)",
                              }
                            : {
                                backgroundColor: "var(--bg-subtle)",
                                borderColor: "var(--border-default)",
                                color: "var(--text-support)",
                              }
                        }
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono text-[10px] uppercase">
                            {commentTarget
                              ? `${commentTarget.kind}: `
                              : "Target: "}
                          </span>
                          <span className="font-semibold">
                            {commentTarget?.label ??
                              activePage?.title ??
                              (nav.view.kind === "agents"
                                ? "Agents"
                                : phaseLabelOf(snapshot, activePhase))}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setRegionCaptureOpen((v) => !v)}
                            title="Freeze UI and draw a rectangle to select an area (⌘⇧A)"
                            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold"
                            style={
                              regionCaptureOpen
                                ? {
                                    backgroundColor: "var(--accent-subtle)",
                                    borderColor: "var(--accent-bg)",
                                    color: "var(--accent-text)",
                                  }
                                : undefined
                            }
                          >
                            <SquareDashedMousePointer className="h-3 w-3" />
                            Select Area
                          </button>
                          {commentTarget && (
                            <button
                              type="button"
                              onClick={() => setCommentTarget(null)}
                              title="Clear target selection"
                              className="p-0.5 hover:opacity-70"
                              aria-label="Clear target"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <textarea
                        ref={commentTextareaRef}
                        rows={3}
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                        placeholder="Write feedback, question, or instruction… (or highlight any text / press ⌘⇧A)"
                        className="at-input mt-2 w-full p-2 text-sm"
                      />
                      <div className="mt-2">
                        <AgentChoice
                          snapshot={snapshot}
                          value={commentAgent}
                          onChange={setCommentAgent}
                          auto={{ action: "comment" }}
                        />
                      </div>
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={!commentBody.trim()}
                          onClick={() => void submitComment(false)}
                          className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                        >
                          Queue for Batch
                        </button>
                        <button
                          type="button"
                          disabled={!commentBody.trim()}
                          onClick={() => void submitComment(true)}
                          className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                        >
                          Send Now
                        </button>
                      </div>
                    </>
                  )}

                  {workspaceComments.length > 0 && (
                    <div className="at-border-subtle mt-4 space-y-2 border-t pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          {(["active", "resolved", "all"] as const).map(
                            (tab) => (
                              <button
                                key={tab}
                                type="button"
                                onClick={() => setCommentFilter(tab)}
                                className={`px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  commentFilter === tab
                                    ? "at-btn-primary"
                                    : "at-btn-secondary"
                                }`}
                              >
                                {tab}
                              </button>
                            ),
                          )}
                        </div>
                        {!readOnly && queuedWorkspaceComments.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              void flushComments("workspace").then(() => load())
                            }
                            className="at-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold"
                          >
                            <Send className="h-3 w-3" />
                            Process ({queuedWorkspaceComments.length})
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={commentSearch}
                          onChange={(e) => setCommentSearch(e.target.value)}
                          placeholder="Search comments or quotes…"
                          className="at-input min-w-0 flex-1 px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setCommentScope((s) =>
                              s === "all" ? "current" : "all",
                            )
                          }
                          title="Toggle between comments on this view vs entire initiative"
                          className="at-btn-secondary shrink-0 px-2 py-1 text-[10px] font-semibold uppercase"
                        >
                          {commentScope === "current" ? "This View" : "All"}
                        </button>
                      </div>

                      {visibleWorkspaceComments.length === 0 ? (
                        <p className="at-text-muted text-xs">
                          No matching {commentFilter} comments.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {threadsOf(
                            visibleWorkspaceComments,
                            workspaceComments,
                          ).map((thread) => (
                            <CommentThread
                              key={thread[0]?.id}
                              comments={thread}
                              snapshot={snapshot}
                              readOnly={readOnly}
                            >
                              {(c) => (
                                <CommentItem
                                  key={c.id}
                                  comment={c}
                                  active={activeCommentId === c.id}
                                  onHover={setHoveredCommentId}
                                  onLocate={locateCommentOnPage}
                                  readOnly={readOnly}
                                  snapshot={snapshot}
                                  onOpenView={openView}
                                />
                              )}
                            </CommentThread>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Inbox Tab (Core) */}
              {rightTab === "inbox" &&
                (() => {
                  const q = inboxSearch.trim().toLowerCase();
                  const filteredInbox = snapshot.inbox.filter((item) => {
                    if (inboxFilter === "unread" && item.read) return false;
                    if (q && !item.summary.toLowerCase().includes(q)) {
                      return false;
                    }
                    return true;
                  });
                  return (
                    <div
                      className="min-h-0 flex-1 overflow-y-auto p-4"
                      data-atelier-component="inbox-panel"
                    >
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <span className="at-text-support text-xs font-semibold tracking-wide uppercase">
                          Updates ({unreadInbox} unread)
                        </span>
                        {!readOnly && snapshot.inbox.length > 0 && (
                          <div className="flex items-center gap-2.5">
                            {unreadInbox > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  void markInboxRead().then(() => load())
                                }
                                className="text-[11px] font-medium hover:underline"
                                style={{ color: "var(--accent-text)" }}
                              >
                                Mark all read
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void clearInbox().then(() => load())
                              }
                              className="text-[11px] font-medium hover:underline"
                              style={{ color: "var(--danger-text)" }}
                            >
                              Clear all
                            </button>
                          </div>
                        )}
                      </div>
                      {snapshot.inbox.length > 0 && (
                        <div className="mb-3 flex items-center gap-1.5">
                          <input
                            type="search"
                            value={inboxSearch}
                            onChange={(e) => setInboxSearch(e.target.value)}
                            placeholder="Filter updates…"
                            className="at-input min-w-0 flex-1 px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setInboxFilter((f) =>
                                f === "all" ? "unread" : "all",
                              )
                            }
                            className={`shrink-0 px-2 py-1 text-[10px] font-semibold uppercase ${
                              inboxFilter === "unread"
                                ? "at-btn-primary"
                                : "at-btn-secondary"
                            }`}
                          >
                            {inboxFilter}
                          </button>
                        </div>
                      )}
                      {snapshot.inbox.length === 0 ? (
                        <p className="at-text-muted text-xs">No updates yet.</p>
                      ) : filteredInbox.length === 0 ? (
                        <p className="at-text-muted text-xs">
                          No matching updates.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {filteredInbox.slice(0, 40).map((item) => (
                            <InboxItem
                              key={item.id}
                              item={item}
                              snapshot={snapshot}
                              readOnly={readOnly}
                              onOpenView={openView}
                              onRemove={() =>
                                void deleteInboxItem(item.id).then(() => load())
                              }
                              onChanged={() => void load()}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })()}

              {/* Self-Dev Inspector Tab (Core) */}
              {rightTab === "self-dev" && snapshot.selfDev && (
                <SelfDevInspector
                  active={!rightCollapsed && rightTab === "self-dev"}
                  activePhase={activePhase}
                  frozen={uiFrozen}
                  snapshot={snapshot}
                  selfDevComments={selfDevComments}
                  onToggleFreeze={() => setUiFrozen((f) => !f)}
                />
              )}
            </>
          )}
        </aside>
      </div>

      {/* Core Overlays */}
      <CommentHighlightsLayer
        // A reply is about the same place as the first comment.
        comments={snapshot.comments.filter((c) => !c.replyTo)}
        activeCommentId={activeCommentId}
        hoveredCommentId={hoveredCommentId}
        selectedTarget={commentTarget}
        viewKey={`${snapshot.activeInitiativeId}:${activePhase}:${nav.view.kind}:${nav.view.kind === "page" ? nav.view.slug : nav.view.kind === "sidebar-view" ? nav.view.viewId : ""}`}
        onClickMark={focusCommentInSidebar}
      />

      <TextSelectionCommenter
        disabled={
          readOnly ||
          regionCaptureOpen ||
          uiFrozen ||
          newInitOpen ||
          Boolean(newPagePhase) ||
          Boolean(pendingConfirm)
        }
        activePhase={activePhase}
        snapshot={snapshot}
        onSubmitted={(targetMode) => {
          openRightTab(targetMode === "self-dev" ? "self-dev" : "comments");
          void load();
        }}
      />

      <RegionCommentOverlay
        active={regionCaptureOpen}
        onClose={() => setRegionCaptureOpen(false)}
        onSelectRegion={(target) => {
          setRegionCaptureOpen(false);
          setCommentTarget(target);
          openRightTab("comments");
          requestAnimationFrame(() => commentTextareaRef.current?.focus());
        }}
      />

      <GlobalSearchModal
        open={searchOpen}
        snapshot={snapshot}
        docsReport={docsReport}
        activePhase={activePhase}
        selectedView={nav.view}
        {...(searchDocPrefix ? { initialDocPathPrefix: searchDocPrefix } : {})}
        onClose={() => setSearchOpen(false)}
        onSelectHit={handleSelectSearchHit}
      />

      <DriftPreviewModal
        open={Boolean(alignPreview)}
        snapshot={snapshot}
        targetLabel={alignPreview?.targetLabel ?? ""}
        driftedPages={alignPreview?.driftedPages ?? []}
        onCancel={() => setAlignPreview(null)}
        onConfirm={({ selectedIds, focusNote, agent }) => {
          if (!alignPreview) return;
          const scopeText =
            selectedIds.length > 0
              ? `Target artifacts: ${selectedIds.join(", ")}.`
              : `Target: "${alignPreview.targetLabel}".`;
          const focusText = focusNote ? ` Focus: ${focusNote}.` : "";
          void emitSignal({
            mode: "single",
            signalTarget: "workspace",
            items: [
              {
                action: "update-downstream",
                ...(agent ? { agent } : {}),
                phase: alignPreview.phase,
                target: {
                  kind: "page",
                  id: alignPreview.targetId,
                  label: alignPreview.targetLabel,
                },
                message: `Align "${alignPreview.targetLabel}" with upstream changes. ${scopeText}${focusText} Check \`atelier drift\` first, apply targeted edits only to selected artifacts, and reconcile via \`atelier reconcile\`.`,
              },
            ],
          }).then(() => load());
          setAlignPreview(null);
        }}
      />

      {playbookDialog?.(() => setPlaybookDialog(null))}

      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ""}
        description={pendingConfirm?.description ?? ""}
        {...(pendingConfirm?.primaryLabel && pendingConfirm?.onPrimary
          ? {
              primaryLabel: pendingConfirm.primaryLabel,
              onPrimary: () => {
                const action = pendingConfirm?.onPrimary;
                setPendingConfirm(null);
                setConfirmAgent("");
                if (action) void action(confirmAgent);
              },
            }
          : {})}
        confirmLabel={pendingConfirm?.confirmLabel ?? "Delete"}
        onCancel={() => {
          setPendingConfirm(null);
          setConfirmAgent("");
        }}
        onConfirm={() => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) void action();
        }}
      >
        {pendingConfirm?.choosesAgent && (
          <AgentChoice
            snapshot={snapshot}
            value={confirmAgent}
            onChange={setConfirmAgent}
            auto={{ action: "update-downstream" }}
          />
        )}
      </ConfirmDialog>

      {/* Validation Integrity Modal */}
      {validationOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            data-atelier-component="validation-modal"
            className="at-surface flex max-h-[82vh] w-full max-w-2xl flex-col border shadow-xl"
          >
            <div className="at-border-subtle flex items-center justify-between border-b px-5 py-3.5">
              <div>
                <h3 className="text-sm font-bold">Workspace Integrity</h3>
                <p className="at-text-muted text-xs">
                  {activeValidation.summary.pageCount} pages ·{" "}
                  {activeValidation.summary.recordCount} records ·{" "}
                  {activeValidation.summary.inlineMermaidCount} inline Mermaid
                  blocks · {valErrors} errors · {valWarnings} warnings
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={validating}
                  onClick={() => void refreshValidation()}
                  className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${validating ? "animate-spin" : ""}`}
                  />
                  Re-validate
                </button>
                {!readOnly && activeValidation.issues.length > 0 && (
                  <WithAgentChoice
                    snapshot={snapshot}
                    auto={{ action: "update-downstream" }}
                  >
                    {(choice) => (
                      <button
                        type="button"
                        onClick={() => {
                          void emitSignal({
                            mode: "single",
                            signalTarget: "workspace",
                            items: [
                              {
                                action: "update-downstream",
                                ...choice,
                                phase: activePhase,
                                target: {
                                  kind: "page",
                                  id: "workspace-validation",
                                  label: "Workspace Integrity",
                                },
                                message: `Fix ${activeValidation.issues.length} validation issue(s) and verify \`atelier validate --strict\` passes cleanly.`,
                              },
                            ],
                          }).then(() => load());
                          setValidationOpen(false);
                        }}
                        className="at-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
                      >
                        <Sparkles className="h-3 w-3" />
                        Fix with Agent
                      </button>
                    )}
                  </WithAgentChoice>
                )}
                <button
                  type="button"
                  onClick={() => setValidationOpen(false)}
                  className="at-btn-secondary p-1"
                  aria-label="Close validation modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {activeValidation.issues.length === 0 ? (
                <div
                  className="flex items-center gap-2.5 border p-4 text-xs"
                  style={{
                    backgroundColor: "var(--positive-subtle)",
                    borderColor: "var(--positive-border)",
                    color: "var(--positive-text)",
                  }}
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>
                    All pages, cross-document links, templates, records, and
                    Mermaid diagrams passed integrity validation.
                  </span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {activeValidation.issues.map((issue) => {
                    const pageSlug = issue.artifactId.startsWith("page:")
                      ? issue.artifactId.slice("page:".length)
                      : null;
                    const targetPage = pageSlug
                      ? snapshot.pages.find((p) => p.slug === pageSlug)
                      : null;
                    const isError = issue.severity === "error";
                    return (
                      <div
                        key={`${issue.code}-${issue.location}-${issue.message}`}
                        className="border p-3 text-xs"
                        style={
                          isError
                            ? {
                                backgroundColor: "var(--danger-subtle)",
                                borderColor: "var(--danger-border)",
                              }
                            : {
                                backgroundColor: "var(--warn-subtle)",
                                borderColor: "var(--warn-border)",
                              }
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-mono text-[11px] font-bold"
                            style={{
                              color: isError
                                ? "var(--danger-text)"
                                : "var(--warn-text)",
                            }}
                          >
                            [{issue.severity.toUpperCase()} · {issue.code}]{" "}
                            {issue.location}
                          </span>
                          {targetPage && (
                            <button
                              type="button"
                              onClick={() => {
                                navigate(
                                  { kind: "page", slug: targetPage.slug },
                                  targetPage.phase,
                                );
                                setValidationOpen(false);
                              }}
                              className="at-btn-secondary px-2 py-0.5 text-[11px] font-semibold"
                            >
                              Open Page
                            </button>
                          )}
                        </div>
                        <p className="mt-1">{issue.message}</p>
                        {issue.suggestion && (
                          <p className="at-text-muted mt-1 text-[11px]">
                            Fix: {issue.suggestion}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Page Modal (template-aware) */}
      {newPagePhase &&
        (() => {
          const phaseTemplates = snapshot.templates.filter(
            (t) => t.defaultPhase === newPagePhase,
          );
          const otherTemplates = snapshot.templates.filter(
            (t) => t.defaultPhase !== newPagePhase,
          );
          const selectedTemplate = snapshot.templates.find(
            (t) => t.id === newPageTemplateId,
          );
          const parentPage = newPageParentSlug
            ? snapshot.pages.find((p) => p.slug === newPageParentSlug)
            : undefined;
          const closeNewPageModal = () => {
            setNewPagePhase(null);
            setNewPageParentSlug(null);
          };
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: backdrop dismiss click
            // biome-ignore lint/a11y/useKeyWithClickEvents: inner form & close button handle keyboard
            <div
              className="fixed inset-0 z-50 flex items-center justify-center p-4"
              style={{ backgroundColor: "rgba(0, 0, 0, 0.55)" }}
              onClick={closeNewPageModal}
            >
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: form stops backdrop propagation */}
              <form
                onClick={(e) => e.stopPropagation()}
                onSubmit={(e) => {
                  e.preventDefault();
                  const phase = newPagePhase;
                  const parentSlug = newPageParentSlug;
                  const rawTitle = newPageTitle.trim();
                  const finalTitle =
                    rawTitle || selectedTemplate?.defaultTitle || "";
                  if (!finalTitle) return;
                  const baseSlug =
                    finalTitle
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, "-")
                      .replace(/^-+|-+$/g, "") || `page-${Date.now()}`;
                  const existingSlugs = new Set(
                    snapshot.pages.map((p) => p.slug),
                  );
                  const slug = existingSlugs.has(baseSlug)
                    ? `${baseSlug}-${Date.now().toString(36).slice(-4)}`
                    : baseSlug;
                  void savePage({
                    slug,
                    phase,
                    docType: selectedTemplate?.id ?? "note",
                    ...(parentSlug ? { parentSlug } : {}),
                    title: finalTitle,
                    summary:
                      newPageSummary.trim() ||
                      selectedTemplate?.defaultSummary ||
                      finalTitle,
                    body:
                      selectedTemplate?.initialBody ?? `# ${finalTitle}\n\n`,
                  }).then(async () => {
                    closeNewPageModal();
                    await load();
                    navigate({ kind: "page", slug }, phase);
                  });
                }}
                className="at-surface at-border w-full max-w-md space-y-3 border p-5 shadow-xl"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">
                    {parentPage
                      ? `New Page under "${parentPage.title}"`
                      : `New Page in ${phaseLabelOf(snapshot, newPagePhase)}`}
                  </h3>
                  <button
                    type="button"
                    onClick={closeNewPageModal}
                    className="at-text-muted p-1 hover:opacity-80"
                    aria-label="Close new page dialog"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold">
                    Template
                    <select
                      value={newPageTemplateId}
                      onChange={(e) => setNewPageTemplateId(e.target.value)}
                      className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
                    >
                      {phaseTemplates.length > 0 && (
                        <optgroup
                          label={`Recommended for ${phaseLabelOf(snapshot, newPagePhase)}`}
                        >
                          {phaseTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {otherTemplates.length > 0 && (
                        <optgroup label="Other templates">
                          {otherTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      <option value="">Blank note</option>
                    </select>
                  </label>
                  {selectedTemplate?.description && (
                    <p className="at-text-muted text-[11px] leading-snug">
                      {selectedTemplate.description}
                    </p>
                  )}
                  <label className="block text-xs font-semibold">
                    Title {newPageTemplateId ? "(optional)" : ""}
                    <input
                      type="text"
                      required={!newPageTemplateId}
                      value={newPageTitle}
                      onChange={(e) => setNewPageTitle(e.target.value)}
                      placeholder={
                        selectedTemplate
                          ? `Defaults to "${selectedTemplate.defaultTitle}"`
                          : "e.g. Working Notes"
                      }
                      className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="block text-xs font-semibold">
                    Summary (optional)
                    <input
                      type="text"
                      value={newPageSummary}
                      onChange={(e) => setNewPageSummary(e.target.value)}
                      placeholder="Short one-line summary"
                      className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
                    />
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={closeNewPageModal}
                    className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="at-btn-primary px-3 py-1.5 text-xs font-semibold"
                  >
                    Create Page
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

      {/* New Initiative Modal */}
      {newInitOpen && (
        // biome-ignore lint/a11y/noStaticElementInteractions: backdrop dismiss click
        // biome-ignore lint/a11y/useKeyWithClickEvents: inner form handles keyboard
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.55)" }}
          onClick={() => setNewInitOpen(false)}
        >
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: form stops backdrop propagation */}
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void handleStartInitiative();
            }}
            className="at-surface at-border w-full max-w-md space-y-3 border p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">New Initiative</h3>
              <button
                type="button"
                onClick={() => setNewInitOpen(false)}
                className="at-text-muted p-1 hover:opacity-80"
                aria-label="Close new initiative dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold">
                Title
                <input
                  type="text"
                  required
                  value={newInitTitle}
                  onChange={(e) => setNewInitTitle(e.target.value)}
                  placeholder="e.g. Payment Retry Redesign"
                  className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
                />
              </label>
              <label className="block text-xs font-semibold">
                Goal (optional)
                <textarea
                  rows={2}
                  value={newInitGoal}
                  onChange={(e) => setNewInitGoal(e.target.value)}
                  placeholder="One-sentence outcome for this initiative"
                  className="at-input mt-1 w-full p-2 text-xs"
                />
              </label>
              <label className="block text-xs font-semibold">
                Playbook
                <select
                  value={newInitPlaybookId || snapshot.playbook.id}
                  onChange={(e) => setNewInitPlaybookId(e.target.value)}
                  aria-describedby="new-initiative-playbook"
                  className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
                >
                  {snapshot.playbooks.map((pb) => (
                    <option key={pb.id} value={pb.id}>
                      {pb.name} (v{pb.version})
                    </option>
                  ))}
                </select>
              </label>
              <p
                id="new-initiative-playbook"
                className="at-text-support text-xs"
              >
                {
                  snapshot.playbooks.find(
                    (pb) =>
                      pb.id === (newInitPlaybookId || snapshot.playbook.id),
                  )?.description
                }
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNewInitOpen(false)}
                className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newInitTitle.trim()}
                className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Create Initiative
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

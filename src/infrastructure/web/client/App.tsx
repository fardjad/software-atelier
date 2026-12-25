import {
  AlertTriangle,
  Bell,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Crosshair,
  FileText,
  Flame,
  Layers,
  Link2,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  SquareDashedMousePointer,
  Sun,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  buildGrillSignal,
  type CommentTarget,
  type GrillScope,
  PHASE_CATALOG,
  type PhaseId,
  type Question,
  resolveDocumentTemplate,
  type SourceAttachment,
  type TemplateBlockKind,
  type WorkspaceValidationReport,
} from "../../../model/index.ts";
import {
  absorbPages,
  activateInitiative,
  answerQuestion,
  batchUpdatePageStatus,
  mergePages,
  movePage,
  type ClientSnapshot,
  createInitiative,
  createSource,
  deleteInitiative,
  deletePage,
  emitSignal,
  fetchSnapshot,
  fetchValidation,
  isStaticReadOnlyMode,
  flushComments,
  markInboxRead,
  patchConfig,
  postComment,
  reconcileDrift,
  requestValidationFix,
} from "./api.ts";
import { resolveCustomBlock } from "./block-registry.ts";
import { AgentActivityBar } from "./components/AgentActivityBar.tsx";
import {
  CommentHighlightsLayer,
  resolveTargetElement,
} from "./components/CommentHighlightsLayer.tsx";
import { CodebaseExplorer } from "./components/CodebaseExplorer.tsx";
import { CommentItem } from "./components/CommentItem.tsx";
import { ConfirmDialog } from "./components/ConfirmDialog.tsx";
import { DiagramCanvas } from "./components/DiagramCanvas.tsx";
import { DocumentCard } from "./components/DocumentCard.tsx";
import { ImpactReportView } from "./components/ImpactReportView.tsx";
import { InitiativeFrontPage } from "./components/InitiativeFrontPage.tsx";
import { MarkdownViewer } from "./components/MarkdownViewer.tsx";
import { PhaseFrontPage } from "./components/PhaseFrontPage.tsx";
import {
  PhaseOutline,
  type PhaseViewTarget,
} from "./components/PhaseOutline.tsx";
import { PlanExecutionPanel } from "./components/PlanExecutionPanel.tsx";
import { RegionCommentOverlay } from "./components/RegionCommentOverlay.tsx";
import { SelfDevInspector } from "./components/SelfDevInspector.tsx";
import { TextSelectionCommenter } from "./components/TextSelectionCommenter.tsx";
import {
  formatNavigationUrl,
  type NavigationState,
  type PageLineageHint,
  parseNavigationUrl,
  resolveNavigationState,
} from "./navigation.ts";
import { usePersistedState } from "./ui-storage.ts";

function QuestionCard({
  question,
  onAnswered,
}: {
  readonly question: Question;
  readonly onAnswered?: () => void;
}) {
  const [selected, setSelected] = useState<string[]>(
    question.answer?.selectedOptionIds
      ? [...question.answer.selectedOptionIds]
      : [],
  );
  const [freeText, setFreeText] = useState(question.answer?.freeText ?? "");
  const [saving, setSaving] = useState(false);

  const toggleOption = (id: string) => {
    if (question.kind === "multi-choice") {
      setSelected((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setSelected([id]);
    }
  };

  const submit = async () => {
    setSaving(true);
    try {
      await answerQuestion(question.id, selected, freeText);
      onAnswered?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="at-surface border p-5"
      data-atelier-component="question-card"
    >
      <div className="at-border-subtle mb-3 flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <h3 className="text-[15px] leading-snug font-semibold">
          {question.title}
        </h3>
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="border px-2 py-0.5 text-[11px] font-semibold"
            style={
              question.reversalCost === "hard"
                ? {
                    backgroundColor: "var(--danger-subtle)",
                    borderColor: "var(--danger-text)",
                    color: "var(--danger-text)",
                  }
                : {
                    backgroundColor: "var(--bg-subtle)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-support)",
                  }
            }
          >
            {question.reversalCost === "hard"
              ? "One-way door"
              : "Easy to reverse"}
          </span>
          <span
            className="border px-2 py-0.5 text-[11px] font-semibold"
            style={
              question.status === "answered"
                ? {
                    backgroundColor: "var(--positive-subtle)",
                    borderColor: "var(--positive-text)",
                    color: "var(--positive-text)",
                  }
                : {
                    backgroundColor: "var(--accent-subtle)",
                    borderColor: "var(--accent-bg)",
                    color: "var(--accent-text)",
                  }
            }
          >
            {question.status}
          </span>
        </div>
      </div>

      <div className="mb-4">
        <MarkdownViewer content={question.prompt} />
      </div>

      {question.options.length > 0 && (
        <div className="mb-4 space-y-2.5">
          {question.options.map((opt) => {
            const active = selected.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleOption(opt.id)}
                className="at-subtle block w-full border p-3.5 text-left transition"
                style={
                  active
                    ? {
                        borderColor: "var(--accent-bg)",
                        backgroundColor: "var(--accent-subtle)",
                      }
                    : undefined
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[13px] leading-snug font-semibold">
                    {opt.label}
                  </span>
                  {opt.recommended && (
                    <span
                      className="shrink-0 border px-1.5 py-0.5 text-[10px] font-semibold"
                      style={{
                        backgroundColor: "var(--accent-subtle)",
                        borderColor: "var(--accent-bg)",
                        color: "var(--accent-text)",
                      }}
                    >
                      Recommended
                    </span>
                  )}
                </div>
                {opt.description && (
                  <div className="at-text-support mt-1.5 text-xs leading-relaxed">
                    <MarkdownViewer content={opt.description} />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      <textarea
        rows={2}
        value={freeText}
        onChange={(e) => setFreeText(e.target.value)}
        placeholder="Add free-text answer, nuance, or alternative…"
        className="at-input w-full p-2.5 text-sm"
      />
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          disabled={saving || (selected.length === 0 && !freeText.trim())}
          onClick={() => void submit()}
          className="at-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          Answer &amp; Signal Agent
        </button>
      </div>
    </div>
  );
}

export function App() {
  const [snapshot, setSnapshot] = useState<ClientSnapshot | null>(null);
  const [activePhase, setActivePhase] = useState<PhaseId>("discover");
  const [selectedView, setSelectedView] = useState<PhaseViewTarget>({
    kind: "initiative-overview",
  });
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const navRef = useRef<NavigationState>({
    phase: "discover",
    view: { kind: "initiative-overview" },
  });
  const initializedNavRef = useRef(false);
  const pageLineageRef = useRef<Map<string, PageLineageHint>>(new Map());
  const snapshotRef = useRef<ClientSnapshot | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<CommentTarget | null>(
    null,
  );
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [hoveredCommentId, setHoveredCommentId] = useState<string | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [commentFilter, setCommentFilter] = usePersistedState<
    "active" | "resolved" | "all"
  >(
    "comment-filter",
    "active",
    (v): v is "active" | "resolved" | "all" =>
      v === "active" || v === "resolved" || v === "all",
  );
  const [commentScope, setCommentScope] = usePersistedState<"all" | "current">(
    "comment-scope",
    "all",
    (v): v is "all" | "current" => v === "all" || v === "current",
  );
  const [commentSearch, setCommentSearch] = useState("");
  const [sourceSearch, setSourceSearch] = useState("");
  const [sourceKindFilter, setSourceKindFilter] = useState<string>("all");
  const [decisionSearch, setDecisionSearch] = useState("");
  const [decisionFilter, setDecisionFilter] = useState<
    "all" | "hard" | "cheap" | "stale"
  >("all");
  const [diagramSearch, setDiagramSearch] = useState("");
  const [glossarySearch, setGlossarySearch] = useState("");
  const [glossaryAreaFilter, setGlossaryAreaFilter] = useState<string>("all");
  const [inboxSearch, setInboxSearch] = useState("");
  const [inboxFilter, setInboxFilter] = usePersistedState<"all" | "unread">(
    "inbox-filter",
    "all",
    (v): v is "all" | "unread" => v === "all" || v === "unread",
  );
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [rightTab, setRightTab] = usePersistedState<
    "comments" | "inbox" | "self-dev"
  >(
    "right-tab",
    "comments",
    (v): v is "comments" | "inbox" | "self-dev" =>
      v === "comments" || v === "inbox" || v === "self-dev",
  );
  const [rightCollapsed, setRightCollapsed] = usePersistedState<boolean>(
    "right-collapsed",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [rightWidth, setRightWidth] = usePersistedState<number>(
    "right-width",
    304,
    (v): v is number => typeof v === "number" && v >= 200 && v <= 700,
  );
  const [resizingRight, setResizingRight] = useState(false);
  const [uiFrozen, setUiFrozen] = useState(false);
  const [regionCaptureOpen, setRegionCaptureOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    readonly title: string;
    readonly description: string;
    readonly primaryLabel?: string;
    readonly onPrimary?: () => Promise<void> | void;
    readonly confirmLabel: string;
    readonly onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [validationReport, setValidationReport] =
    useState<WorkspaceValidationReport | null>(null);
  const [validationOpen, setValidationOpen] = useState(false);
  const [validating, setValidating] = useState(false);
  const [newInitOpen, setNewInitOpen] = useState(false);
  const [newInitTitle, setNewInitTitle] = useState("");
  const [newInitGoal, setNewInitGoal] = useState("");
  const [newInitPlaybookId, setNewInitPlaybookId] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState<boolean>(
    "sidebar-collapsed",
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const [sidebarWidth, setSidebarWidth] = usePersistedState<number>(
    "sidebar-width",
    228,
    (v): v is number => typeof v === "number" && v >= 160 && v <= 560,
  );
  const [resizingSidebar, setResizingSidebar] = useState(false);

  const openRightTab = (tab: "comments" | "inbox" | "self-dev") => {
    setRightTab(tab);
    setRightCollapsed(false);
  };
  const [theme, setTheme] = useState<"system" | "light" | "dark">(() => {
    try {
      const stored = window.localStorage.getItem("atelier-theme");
      return stored === "light" || stored === "dark" ? stored : "system";
    } catch {
      return "system";
    }
  });
  const [sourceContent, setSourceContent] = useState("");

  const cycleTheme = () => {
    const next =
      theme === "system" ? "light" : theme === "light" ? "dark" : "system";
    setTheme(next);
    try {
      if (next === "system") {
        window.localStorage.removeItem("atelier-theme");
        delete document.documentElement.dataset.theme;
      } else {
        window.localStorage.setItem("atelier-theme", next);
        document.documentElement.dataset.theme = next;
      }
      const meta = document.querySelector('meta[name="color-scheme"]');
      if (meta)
        meta.setAttribute("content", next === "system" ? "light dark" : next);
    } catch {
      // Ignore storage errors
    }
  };
  const [sourceAttachments, setSourceAttachments] = useState<
    SourceAttachment[]
  >([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshValidation = useCallback(async () => {
    setValidating(true);
    try {
      const report = await fetchValidation();
      setValidationReport(report);
    } catch {
      // Keep snapshot structural validation fallback if full Mermaid check fails transiently
    } finally {
      setValidating(false);
    }
  }, []);

  const scrollToViewAnchor = useCallback((view: PhaseViewTarget) => {
    const scrollId =
      view.kind === "page"
        ? view.headingId
        : view.kind === "artifact"
          ? view.anchorId
          : undefined;
    if (!scrollId) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.getElementById(scrollId)?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    });
  }, []);

  const parseCurrentUrl = useCallback((): NavigationState | null => {
    if (isStaticReadOnlyMode()) {
      const params = new URLSearchParams(window.location.search);
      const route = params.get("route") || "/";
      return parseNavigationUrl(route, window.location.hash);
    }
    return parseNavigationUrl(window.location.pathname, window.location.hash);
  }, []);

  const syncHistoryUrl = useCallback(
    (state: NavigationState, mode: "push" | "replace") => {
      if (isStaticReadOnlyMode()) {
        const formatted = formatNavigationUrl(state);
        const [routePath, routeHash = ""] = formatted.split("#");
        const url = new URL(window.location.href);
        const activeId = snapshotRef.current?.activeInitiativeId;
        if (activeId) url.searchParams.set("initiative", activeId);
        if (routePath && routePath !== "/") {
          url.searchParams.set("route", routePath);
        } else {
          url.searchParams.delete("route");
        }
        url.hash = routeHash ? `#${routeHash}` : "";
        const nextHref = `${url.pathname}${url.search}${url.hash}`;
        const currentHref = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (nextHref === currentHref) return;
        if (mode === "push") {
          window.history.pushState(null, "", nextHref);
        } else {
          window.history.replaceState(null, "", nextHref);
        }
        return;
      }
      const nextUrl = formatNavigationUrl(state);
      const currentUrl = `${window.location.pathname}${window.location.hash}`;
      if (nextUrl === currentUrl) return;
      if (mode === "push") {
        window.history.pushState(null, "", nextUrl);
      } else {
        window.history.replaceState(null, "", nextUrl);
      }
    },
    [],
  );

  const applyNavigation = useCallback(
    (
      phase: PhaseId,
      view: PhaseViewTarget,
      options?: {
        readonly history?: "push" | "replace" | "none";
        readonly recoveryReason?: string | null;
      },
    ) => {
      const next: NavigationState = { phase, view };
      navRef.current = next;
      setActivePhase(phase);
      setSelectedView(view);
      if (options?.recoveryReason !== undefined) {
        setRecoveryNotice(options.recoveryReason);
      } else {
        setRecoveryNotice(null);
      }
      const historyMode = options?.history ?? "push";
      if (historyMode !== "none") {
        syncHistoryUrl(next, historyMode);
      }
      scrollToViewAnchor(view);
    },
    [scrollToViewAnchor, syncHistoryUrl],
  );

  const load = useCallback(async () => {
    const data = await fetchSnapshot();
    for (const p of data.pages) {
      pageLineageRef.current.set(p.slug, {
        phase: p.phase,
        ...(p.parentSlug ? { parentSlug: p.parentSlug } : {}),
      });
    }
    snapshotRef.current = data;
    setSnapshot(data);

    const requested = initializedNavRef.current
      ? navRef.current
      : parseCurrentUrl();
    const resolved = resolveNavigationState(
      requested,
      {
        pages: data.pages,
        enabledPhases: data.config.enabledPhases,
      },
      pageLineageRef.current,
    );
    const wasFirstLoad = !initializedNavRef.current;
    initializedNavRef.current = true;

    const currentNav = navRef.current;
    const navChanged =
      wasFirstLoad ||
      resolved.recovered ||
      resolved.phase !== currentNav.phase ||
      formatNavigationUrl(resolved) !== formatNavigationUrl(currentNav);

    if (navChanged) {
      applyNavigation(resolved.phase, resolved.view, {
        history: "replace",
        recoveryReason: resolved.recovered
          ? (resolved.recoveryReason ?? null)
          : null,
      });
    }
    void refreshValidation();
  }, [applyNavigation, refreshValidation]);

  useEffect(() => {
    void load();
    if (isStaticReadOnlyMode()) return;
    const es = new EventSource("/api/events");
    es.addEventListener("workspace-updated", () => {
      void load();
    });
    es.addEventListener("hmr-reload", () => {
      window.location.reload();
    });
    return () => es.close();
  }, [load]);

  // Keep browser Back/Forward buttons synchronized with resilient recovery
  useEffect(() => {
    const onPopState = () => {
      const snap = snapshotRef.current;
      if (!snap) return;
      const requested = parseCurrentUrl();
      const resolved = resolveNavigationState(
        requested,
        {
          pages: snap.pages,
          enabledPhases: snap.config.enabledPhases,
        },
        pageLineageRef.current,
      );
      applyNavigation(resolved.phase, resolved.view, {
        history: resolved.recovered ? "replace" : "none",
        recoveryReason: resolved.recovered
          ? (resolved.recoveryReason ?? null)
          : null,
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [applyNavigation]);

  useEffect(() => {
    if (!resizingSidebar && !resizingRight) return;
    const onMove = (event: MouseEvent) => {
      if (resizingSidebar) {
        setSidebarWidth(Math.min(400, Math.max(180, event.clientX)));
      }
      if (resizingRight) {
        setRightWidth(
          Math.min(600, Math.max(280, window.innerWidth - event.clientX)),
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
  }, [resizingSidebar, resizingRight]);

  // Global keyboard shortcuts:
  // - Cmd/Ctrl + Shift + A (all modes): freeze UI & draw a rectangle to comment on any area
  // - Cmd/Ctrl + Shift + F (self-dev mode): freeze UI state & open Self-Dev tab in right sidebar
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "a") {
        event.preventDefault();
        event.stopPropagation();
        setRegionCaptureOpen((prev) => !prev);
        return;
      }
      if (key === "f" && snapshot?.selfDev) {
        event.preventDefault();
        event.stopPropagation();
        setUiFrozen((prev) => {
          const next = !prev;
          if (next) {
            setRightTab("self-dev");
            setRightCollapsed(false);
          }
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [snapshot?.selfDev]);

  const focusCommentInSidebar = useCallback(
    (commentId: string) => {
      const found = snapshot?.comments.find((c) => c.id === commentId);
      if (!found) return;
      setActiveCommentId(commentId);
      if (found.status === "resolved") setCommentFilter("all");
      setCommentScope("all");
      const selfDevTarget =
        found.target.kind === "ui-element" || found.context?.selfDev === true;
      setRightTab(selfDevTarget ? "self-dev" : "comments");
      setRightCollapsed(false);
      requestAnimationFrame(() => {
        document
          .getElementById(`comment-card-${commentId}`)
          ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    },
    [snapshot],
  );

  if (!snapshot) {
    return (
      <div className="at-page at-text-support flex min-h-screen items-center justify-center text-sm">
        Loading Atelier workspace…
      </div>
    );
  }

  const enabledPhases = snapshot.config.enabledPhases;
  const isSelfDevComment = (c: (typeof snapshot.comments)[number]) =>
    c.target.kind === "ui-element" || c.context?.selfDev === true;
  const workspaceComments = snapshot.comments.filter(
    (c) => !isSelfDevComment(c),
  );
  const selfDevComments = snapshot.comments.filter(isSelfDevComment);
  const queuedWorkspaceComments = workspaceComments.filter(
    (c) => c.status === "queued" && c.author === "human",
  );
  const commentBelongsToCurrentView = (
    c: (typeof snapshot.comments)[number],
  ) => {
    if (selectedView.kind === "initiative-overview") return true;
    if (c.phase !== activePhase) return false;
    if (selectedView.kind === "page") {
      return (
        c.target.id === selectedView.slug ||
        c.target.id.startsWith(`${selectedView.slug}#`) ||
        c.target.textSelection?.pageSlug === selectedView.slug
      );
    }
    return true;
  };

  const searchNeedle = commentSearch.trim().toLowerCase();
  const visibleWorkspaceComments = workspaceComments.filter((c) => {
    if (commentFilter === "active" && c.status === "resolved") return false;
    if (commentFilter === "resolved" && c.status !== "resolved") return false;
    if (commentScope === "current" && !commentBelongsToCurrentView(c))
      return false;
    if (searchNeedle) {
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
      if (!hay.includes(searchNeedle)) return false;
    }
    return true;
  });
  const queuedCount = queuedWorkspaceComments.length;
  const unreadInbox = snapshot.inbox.filter((i) => !i.read).length;
  const activeSignals = snapshot.signals.filter(
    (s) => s.status === "pending" || s.status === "acknowledged",
  );
  const pendingSignals = activeSignals.length;
  const latestCompletedSignal =
    [...snapshot.signals]
      .filter((s) => s.status === "completed" && s.completedAt)
      .sort((a, b) =>
        (b.completedAt ?? "").localeCompare(a.completedAt ?? ""),
      )[0] ?? null;

  const togglePhase = async (phase: PhaseId) => {
    const has = enabledPhases.includes(phase);
    const next = has
      ? enabledPhases.filter((p) => p !== phase)
      : [...enabledPhases, phase];
    await patchConfig({ enabledPhases: next });
    if (!has) {
      applyNavigation(phase, { kind: "overview" }, { history: "push" });
    }
  };

  const submitComment = async (immediate: boolean) => {
    if (!commentBody.trim()) return;
    const target: CommentTarget = selectedTarget ?? {
      kind: "page",
      id: activePhase,
      label: PHASE_CATALOG[activePhase].label,
    };
    await postComment({
      phase: activePhase,
      target,
      body: commentBody.trim(),
      immediate,
      context: {
        phase: activePhase,
        selfDev: false,
        urlPath: window.location.pathname,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      },
    });
    setCommentBody("");
  };

  const ARTIFACT_SECTION_LABELS: Record<string, string> = {
    sources: "Discovery Sources",
    decisions: "Living Decisions",
    diagrams: "Diagrams",
    glossary: "Glossary",
    plan: "Executable Plan",
    report: "Build Report",
    questions: "Open Questions",
  };

  const resolveCurrentGrillScope = (): GrillScope => {
    if (selectedView.kind === "page") {
      const currentPage = snapshot.pages.find(
        (p) => p.slug === selectedView.slug,
      );
      if (currentPage) {
        return {
          kind: "page",
          slug: currentPage.slug,
          title: currentPage.title,
          phase: currentPage.phase,
          docType: currentPage.docType,
        };
      }
    }
    if (selectedView.kind === "initiative-overview") {
      return {
        kind: "initiative-overview",
        initiativeId: snapshot.config.id,
        title: snapshot.config.title,
      };
    }
    if (selectedView.kind === "impact-report") {
      return {
        kind: "impact-report",
        initiativeTitle: snapshot.config.title,
      };
    }
    if (selectedView.kind === "artifact") {
      return {
        kind: "artifact",
        phase: activePhase,
        section: selectedView.section,
        sectionLabel:
          ARTIFACT_SECTION_LABELS[selectedView.section] ?? selectedView.section,
      };
    }
    const playbookPhase = snapshot.playbook.phases.find(
      (p) => p.id === activePhase,
    );
    return {
      kind: "phase-cover",
      phase: activePhase,
      ...(playbookPhase ? { phaseLabel: playbookPhase.label } : {}),
    };
  };

  const currentGrill = buildGrillSignal(resolveCurrentGrillScope());

  const triggerGrill = async () => {
    await emitSignal({
      mode: "single",
      signalTarget: "workspace",
      items: [currentGrill.item],
    });
  };

  const readFilesAsAttachments = async (files: FileList | File[]) => {
    const list = Array.from(files);
    const loaded = await Promise.all(
      list.map(
        (file) =>
          new Promise<SourceAttachment>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                id: `att-${crypto.randomUUID().slice(0, 8)}`,
                name: file.name,
                mimeType: file.type || "application/octet-stream",
                size: file.size,
                dataUrl: String(reader.result ?? ""),
              });
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          }),
      ),
    );
    setSourceAttachments((prev) => [...prev, ...loaded]);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void readFilesAsAttachments(e.target.files);
      e.target.value = "";
    }
  };

  const handleFileDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void readFilesAsAttachments(e.dataTransfer.files);
    }
  };

  const addDiscoverySource = async () => {
    const trimmed = sourceContent.trim();
    const hasFiles = sourceAttachments.length > 0;
    if (!trimmed && !hasFiles) return;

    const firstLine = trimmed.split("\n")[0]?.trim().slice(0, 72) ?? "";
    const finalTitle =
      firstLine || sourceAttachments[0]?.name || "Discovery input";

    await createSource({
      title: finalTitle,
      kind: hasFiles ? "upload" : "note",
      content: trimmed,
      ...(hasFiles ? { attachments: sourceAttachments } : {}),
    });

    await emitSignal({
      mode: "single",
      signalTarget: "workspace",
      items: [
        {
          action: "fetch-source",
          phase: "discover",
          message:
            trimmed || `Process ${sourceAttachments.length} attached file(s)`,
          metadata: {
            attachmentNames: sourceAttachments.map((a) => a.name),
          },
        },
      ],
    });

    setSourceContent("");
    setSourceAttachments([]);
  };

  const phasePages = snapshot.pages.filter((p) => p.phase === activePhase);
  const phaseDiagrams = snapshot.diagrams.filter(
    (d) => d.phase === activePhase,
  );
  const phaseQuestions = snapshot.questions.filter(
    (q) => q.phase === activePhase,
  );
  const openPhaseQuestions = phaseQuestions.filter((q) => q.status === "open");
  const answeredPhaseQuestions = phaseQuestions.filter(
    (q) => q.status === "answered",
  );

  const navigateTo = (phase: PhaseId, target: PhaseViewTarget) => {
    applyNavigation(phase, target, { history: "push" });
  };

  const navigateView = (target: PhaseViewTarget) => {
    navigateTo(activePhase, target);
  };

  const locateCommentOnPage = (comment: (typeof snapshot.comments)[number]) => {
    setActiveCommentId(comment.id);
    const t = comment.target;
    let nextView: PhaseViewTarget = { kind: "overview" };
    if (t.kind === "text-selection" && t.textSelection?.pageSlug) {
      nextView = { kind: "page", slug: t.textSelection.pageSlug };
    } else if (t.kind === "page") {
      nextView = { kind: "page", slug: t.id };
    } else if (t.kind === "section") {
      const [slug] = t.id.split("#");
      if (slug) nextView = { kind: "page", slug };
    } else if (
      t.kind === "diagram" ||
      t.kind === "diagram-node" ||
      t.kind === "diagram-edge" ||
      t.kind === "diagram-region"
    ) {
      nextView = { kind: "artifact", section: "diagrams" };
    } else if (t.kind === "decision") {
      nextView = {
        kind: "artifact",
        section: "decisions",
        anchorId: `decision-${t.id}`,
      };
    } else if (t.kind === "glossary-term") {
      nextView = {
        kind: "artifact",
        section: "glossary",
        anchorId: `term-${t.id}`,
      };
    } else if (t.kind === "question") {
      nextView = {
        kind: "artifact",
        section: "questions",
        anchorId: `question-${t.id}`,
      };
    } else if (t.kind === "plan-step") {
      nextView = { kind: "artifact", section: "plan" };
    }

    applyNavigation(comment.phase, nextView, { history: "push" });

    // Wait two animation frames for view & <mark> highlights to mount, then scroll into center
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
        const el = resolveTargetElement(t);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  };

  const selectTargetForComment = (target: CommentTarget) => {
    setSelectedTarget(target);
    setActiveCommentId(null);
    openRightTab("comments");
    requestAnimationFrame(() => {
      commentTextareaRef.current?.focus();
    });
  };

  const selectedPage =
    selectedView.kind === "page"
      ? (phasePages.find((p) => p.slug === selectedView.slug) ?? null)
      : null;

  const selectedPageTemplate = selectedPage
    ? resolveDocumentTemplate(selectedPage.docType, snapshot.templates)
    : null;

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
    applyNavigation("discover", { kind: "initiative-overview" }, { history: "push" });
    await load();
  };

  const handleSelectInitiative = async (id: string) => {
    applyNavigation("discover", { kind: "initiative-overview" }, { history: "push" });
    if (id !== snapshot.activeInitiativeId) {
      await activateInitiative(id);
      await load();
    }
  };

  const handleDeleteInitiative = async (id: string) => {
    await deleteInitiative(id);
    applyNavigation("discover", { kind: "initiative-overview" }, { history: "replace" });
    await load();
  };

  return (
    <div
      className="at-page flex h-screen flex-col overflow-hidden"
      data-atelier-component="app-shell"
    >
      <header
        className="at-surface z-30 shrink-0 border-b"
        data-atelier-component="header"
      >
        <div className="flex items-center justify-between gap-4 px-5 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="at-btn-secondary flex h-8 w-8 items-center justify-center"
              aria-label={
                sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
              }
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
            <div className="at-btn-primary flex h-8 w-8 items-center justify-center">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight">Atelier</h1>
                <span className="at-text-muted text-xs">/</span>
                <button
                  type="button"
                  onClick={() =>
                    navigateTo(activePhase, { kind: "initiative-overview" })
                  }
                  className="text-xs font-semibold hover:underline"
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
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRegionCaptureOpen((v) => !v)}
              title="Freeze UI and draw a rectangle to comment on any area (⌘⇧A)"
              className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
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
              <SquareDashedMousePointer className="h-3.5 w-3.5" />
              Select Area
              <kbd className="at-subtle border px-1 py-0.5 font-mono text-[10px] font-medium">
                ⌘⇧A
              </kbd>
            </button>

            {(() => {
              const activeValidation = validationReport ?? snapshot.validation;
              const errors = activeValidation?.summary.errorCount ?? 0;
              const warnings = activeValidation?.summary.warningCount ?? 0;
              return (
                <button
                  type="button"
                  data-atelier-component="header-validation-action"
                  onClick={() => setValidationOpen(true)}
                  title={
                    errors > 0
                      ? `${errors} error(s), ${warnings} warning(s) across pages and diagrams`
                      : warnings > 0
                        ? `${warnings} warning(s) across pages and diagrams`
                        : "All pages, links, and diagrams validated cleanly"
                  }
                  className="inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                  style={
                    errors > 0
                      ? {
                          backgroundColor: "var(--danger-subtle)",
                          borderColor: "var(--danger-border)",
                          color: "var(--danger-text)",
                        }
                      : warnings > 0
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
                  {errors > 0 || warnings > 0 ? (
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>
                    {errors > 0
                      ? `${errors} Integrity ${errors === 1 ? "Error" : "Errors"}`
                      : warnings > 0
                        ? `${warnings} ${warnings === 1 ? "Warning" : "Warnings"}`
                        : "Valid"}
                  </span>
                </button>
              );
            })()}

            {snapshot.drift && snapshot.drift.driftedCount > 0 && (
              <button
                type="button"
                data-atelier-component="header-drift-action"
                onClick={() => void reconcileDrift({ mode: "signal-agent" })}
                title={`${snapshot.drift.driftedCount} downstream artifact(s) are stale after upstream edits. Click to signal the agent to update them.`}
                className="inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {snapshot.drift.driftedCount} Stale · Sync with Agent
                </span>
              </button>
            )}

            <button
              type="button"
              data-atelier-component="header-grill-action"
              title={currentGrill.tooltip}
              onClick={() => void triggerGrill()}
              className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <Flame className="h-3.5 w-3.5 text-orange-500" />
              Grill Page
            </button>

            <button
              type="button"
              onClick={() => setRightCollapsed((c) => !c)}
              title={
                rightCollapsed ? "Expand right panel" : "Collapse right panel"
              }
              className="at-btn-secondary flex h-8 w-8 items-center justify-center"
              aria-label={
                rightCollapsed ? "Expand right panel" : "Collapse right panel"
              }
            >
              {rightCollapsed ? (
                <PanelRightOpen className="h-4 w-4" />
              ) : (
                <PanelRightClose className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      <AgentActivityBar
        activeSignals={activeSignals}
        latestCompleted={latestCompletedSignal}
        onCancelled={() => void load()}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside
          data-atelier-component="sidebar"
          style={{ width: sidebarCollapsed ? 52 : sidebarWidth }}
          className="at-surface relative flex min-h-0 shrink-0 flex-col overflow-hidden border-r select-none"
        >
          <PhaseOutline
            snapshot={snapshot}
            enabledPhases={enabledPhases}
            activePhase={activePhase}
            selectedView={selectedView}
            onSelect={navigateTo}
            onEnablePhase={(phase) => void togglePhase(phase)}
            onRemovePhase={(phase) => {
              setPendingConfirm({
                title: `Remove "${PHASE_CATALOG[phase].label}"?`,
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
                title: `Remove "${target?.title ?? slug}"?`,
                description:
                  "Choose Absorb & Remove (recommended) so the agent retains durable decisions, invariants, and links before deleting — or Discard Immediately to permanently delete the file right now.",
                primaryLabel: "Absorb & Remove",
                onPrimary: async () => {
                  await absorbPages([slug]);
                  await load();
                },
                confirmLabel: "Discard Immediately",
                onConfirm: async () => {
                  await deletePage(slug);
                  await load();
                },
              });
            }}
            onMovePage={(input) => {
              void (async () => {
                await movePage(input);
                await load();
              })();
            }}
            onBatchSetStatus={(pages, status) => {
              void (async () => {
                await batchUpdatePageStatus(pages, status);
                await load();
              })();
            }}
            onBatchMerge={(pages) => {
              const first = snapshot.pages.find((p) => p.slug === pages[0]);
              setPendingConfirm({
                title: `Merge ${pages.length} pages?`,
                description: `The agent will synthesize and deduplicate the ${pages.length} selected pages into "${first?.title ?? pages[0]}", repoint any incoming page links, delete the merged-away pages, and run atelier validate.`,
                primaryLabel: `Merge ${pages.length} Pages`,
                onPrimary: async () => {
                  await mergePages(pages);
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
                title: `Remove ${parts.join(" and ")}?`,
                description:
                  pages.length > 0
                    ? "Choose Absorb & Remove (recommended) so the agent retains durable decisions, invariants, and links from the selected pages before deleting — or Discard Immediately to permanently delete them right now."
                    : "Selected optional phases will be hidden from this initiative (and can be re-enabled anytime).",
                ...(pages.length > 0
                  ? {
                      primaryLabel: `Absorb & Remove (${pages.length})`,
                      onPrimary: async () => {
                        await absorbPages(pages);
                        if (phases.length > 0) {
                          const phaseSet = new Set(phases);
                          const nextEnabled = enabledPhases.filter(
                            (p) => !phaseSet.has(p),
                          );
                          await patchConfig({ enabledPhases: nextEnabled });
                        }
                        await load();
                      },
                    }
                  : {}),
                confirmLabel:
                  pages.length > 0
                    ? `Discard Immediately (${pages.length + phases.length})`
                    : `Remove (${phases.length})`,
                onConfirm: async () => {
                  for (const slug of pages) {
                    await deletePage(slug);
                  }
                  if (phases.length > 0) {
                    const phaseSet = new Set(phases);
                    const nextEnabled = enabledPhases.filter(
                      (p) => !phaseSet.has(p),
                    );
                    await patchConfig({ enabledPhases: nextEnabled });
                  }
                  await load();
                },
              });
            }}
            onSelectInitiative={(id) => void handleSelectInitiative(id)}
            onNewInitiative={() => {
              setNewInitPlaybookId(snapshot.playbook.id);
              setNewInitOpen(true);
            }}
            onDeleteInitiative={(id) => {
              const target = snapshot.initiatives.find((i) => i.id === id);
              setPendingConfirm({
                title: `Delete initiative "${target?.title ?? id}"?`,
                description:
                  "This permanently deletes the entire initiative and all of its documents, decisions, diagrams, and comments. This cannot be undone.",
                confirmLabel: "Delete Initiative",
                onConfirm: async () => {
                  await handleDeleteInitiative(id);
                },
              });
            }}
            collapsed={sidebarCollapsed}
          />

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
              {!sidebarCollapsed && pendingSignals > 0 && (
                <span
                  title="Pending agent signals"
                  className="border px-2 py-1.5 font-mono text-[10px] font-semibold"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  {pendingSignals} pending
                </span>
              )}
            </div>
          </div>

          {!sidebarCollapsed && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onMouseDown={() => setResizingSidebar(true)}
              className="absolute top-0 right-0 bottom-0 w-1.5 cursor-col-resize hover:bg-sky-500/40"
            />
          )}
        </aside>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-6 lg:px-8 lg:py-7">
          <section className="mx-auto max-w-5xl space-y-6">
            {recoveryNotice && (
              <div
                data-atelier-component="navigation-recovery-banner"
                className="flex items-center justify-between gap-2 border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {recoveryNotice}
                </span>
                <button
                  type="button"
                  onClick={() => setRecoveryNotice(null)}
                  className="at-btn-secondary p-0.5"
                  aria-label="Dismiss navigation notice"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {selectedView.kind !== "initiative-overview" && (
              <nav
                aria-label="Breadcrumb"
                className="at-text-muted flex items-center gap-1.5 text-xs"
                data-atelier-component="phase-breadcrumb"
              >
                <button
                  type="button"
                  onClick={() =>
                    navigateTo(activePhase, { kind: "initiative-overview" })
                  }
                  className="at-text-support hover:underline"
                >
                  {snapshot.config.title}
                </button>
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                {selectedView.kind === "impact-report" ? (
                  <span
                    className="truncate font-semibold"
                    style={{ color: "var(--text-default)" }}
                  >
                    Atelier Impact
                  </span>
                ) : selectedView.kind === "overview" ? (
                  <span
                    className="truncate font-semibold"
                    style={{ color: "var(--text-default)" }}
                  >
                    {PHASE_CATALOG[activePhase].label}
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        navigateTo(activePhase, { kind: "overview" })
                      }
                      className="at-text-support hover:underline"
                    >
                      {PHASE_CATALOG[activePhase].label}
                    </button>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                    <span
                      className="truncate font-semibold"
                      style={{ color: "var(--text-default)" }}
                    >
                      {selectedView.kind === "page"
                        ? (selectedPage?.title ?? selectedView.slug)
                        : selectedView.section === "sources"
                          ? "Discovery Input & Sources"
                          : selectedView.section === "decisions"
                            ? "Living Decisions"
                            : selectedView.section === "diagrams"
                              ? "Interactive Diagrams"
                              : selectedView.section === "glossary"
                                ? "Living Glossary"
                                  : selectedView.section === "plan"
                                    ? "Executable Plan"
                                    : "Open Questions"}
                    </span>
                  </>
                )}
              </nav>
            )}

            {selectedView.kind === "initiative-overview" && (
              <InitiativeFrontPage
                snapshot={snapshot}
                enabledPhases={enabledPhases}
                onOpenPhase={(phase) => navigateTo(phase, { kind: "overview" })}
                onOpenImpactReport={() =>
                  navigateTo(activePhase, { kind: "impact-report" })
                }
                onEnablePhase={(phase) => void togglePhase(phase)}
              />
            )}

            {selectedView.kind === "impact-report" && (
              <ImpactReportView
                initiativeTitle={snapshot.config.title}
                report={snapshot.impactReport}
                plan={snapshot.plan}
                onSaved={() => void load()}
              />
            )}

            {selectedView.kind === "overview" && (
              <PhaseFrontPage
                snapshot={snapshot}
                activePhase={activePhase}
                onSelectView={navigateView}
              />
            )}

            {selectedView.kind === "page" &&
              selectedPage &&
              selectedPageTemplate && (
                <DocumentCard
                  key={selectedPage.slug}
                  page={selectedPage}
                  template={selectedPageTemplate}
                  comments={snapshot.comments}
                  diagrams={snapshot.diagrams}
                  {...(() => {
                    const dn = snapshot.drift?.nodes.find(
                      (n) => n.id === `page:${selectedPage.slug}`,
                    );
                    return dn ? { driftNode: dn } : {};
                  })()}
                  validationIssues={(
                    validationReport ?? snapshot.validation
                  ).issues.filter(
                    (i) => i.artifactId === `page:${selectedPage.slug}`,
                  )}
                  activeSignals={activeSignals}
                  onSelectTarget={selectTargetForComment}
                  onFocusComment={focusCommentInSidebar}
                  onNavigatePage={(slug) => {
                    const targetPage = snapshot.pages.find(
                      (p) => p.slug === slug,
                    );
                    if (targetPage) {
                      navigateTo(targetPage.phase, {
                        kind: "page",
                        slug: targetPage.slug,
                      });
                    }
                  }}
                  onDeleted={() => void load()}
                  renderEmbeddedBlock={(block: TemplateBlockKind) => {
                    // Keep documents focused on their prose — link cleanly to structured artifacts instead of duplicating them inline
                    if (
                      block === "phase-questions" &&
                      openPhaseQuestions.length > 0
                    ) {
                      return (
                        <div
                          id="section-questions"
                          className="scroll-mt-20 space-y-3"
                        >
                          <h3 className="at-text-muted text-xs font-semibold uppercase tracking-wider">
                            Open Questions ({openPhaseQuestions.length})
                          </h3>
                          {openPhaseQuestions.map((q) => (
                            <QuestionCard
                              key={q.id}
                              question={q}
                              onAnswered={() => void load()}
                            />
                          ))}
                        </div>
                      );
                    }
                    if (block === "discovery-input") {
                      return (
                        <div className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-xs">
                          <span className="at-text-support">
                            <strong style={{ color: "var(--text-default)" }}>
                              Discovery Input &amp; Sources
                            </strong>{" "}
                            · {snapshot.sources.length} captured
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              navigateView({
                                kind: "artifact",
                                section: "sources",
                              })
                            }
                            className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
                          >
                            Open Sources
                          </button>
                        </div>
                      );
                    }
                    if (block === "decisions-ledger") {
                      return (
                        <div className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-xs">
                          <span className="at-text-support">
                            <strong style={{ color: "var(--text-default)" }}>
                              Living Decisions
                            </strong>{" "}
                            · {snapshot.decisions.length} recorded
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              navigateView({
                                kind: "artifact",
                                section: "decisions",
                              })
                            }
                            className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
                          >
                            Open Decisions
                          </button>
                        </div>
                      );
                    }
                    if (block === "diagrams-canvas") {
                      const count = (
                        phaseDiagrams.length > 0
                          ? phaseDiagrams
                          : snapshot.diagrams
                      ).length;
                      if (count === 0) return null;
                      return (
                        <div className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-xs">
                          <span className="at-text-support">
                            <strong style={{ color: "var(--text-default)" }}>
                              Interactive Diagrams
                            </strong>{" "}
                            · {count} diagram{count === 1 ? "" : "s"}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              navigateView({
                                kind: "artifact",
                                section: "diagrams",
                              })
                            }
                            className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
                          >
                            Open Diagrams
                          </button>
                        </div>
                      );
                    }
                    if (block === "glossary-table") {
                      return (
                        <div className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-xs">
                          <span className="at-text-support">
                            <strong style={{ color: "var(--text-default)" }}>
                              Living Glossary
                            </strong>{" "}
                            · {snapshot.glossary.length} term
                            {snapshot.glossary.length === 1 ? "" : "s"}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              navigateView({
                                kind: "artifact",
                                section: "glossary",
                              })
                            }
                            className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
                          >
                            Open Glossary
                          </button>
                        </div>
                      );
                    }
                    if (block === "executable-plan-spec") {
                      return (
                        <PlanExecutionPanel
                          plan={snapshot.plan}
                          onUpdated={() => void load()}
                        />
                      );
                    }

                if (block === "codebase-explorer") {
                  return (
                    <CodebaseExplorer
                      pageSlug={selectedPage.slug}
                      comments={snapshot.comments}
                      onSelectTarget={selectTargetForComment}
                      onFocusComment={focusCommentInSidebar}
                    />
                  );
                }
                    const customRenderer = resolveCustomBlock(block);
                    if (customRenderer) {
                      return customRenderer({
                        blockId: block,
                        page: selectedPage,
                        template: selectedPageTemplate,
                        comments: snapshot.comments,
                        onSelectTarget: selectTargetForComment,
                        onFocusComment: focusCommentInSidebar,
                        onNavigatePage: (slug) => {
                          const targetPage = snapshot.pages.find(
                            (p) => p.slug === slug,
                          );
                          if (targetPage) {
                            navigateTo(targetPage.phase, {
                              kind: "page",
                              slug: targetPage.slug,
                            });
                          }
                        },
                      });
                    }
                    return null;
                  }}
                />
              )}

            {selectedView.kind === "artifact" &&
              selectedView.section === "sources" &&
              activePhase === "discover" && (
                <div
                  id="section-sources"
                  className="at-surface scroll-mt-20 border p-5"
                  data-atelier-component="discovery-sources"
                >
                  <div className="mb-3">
                    <h3 className="text-sm font-semibold">Discovery Input</h3>
                    <p className="at-text-support text-xs">
                      Write notes, paste links, or drop images &amp; files — the
                      agent will extract links and process everything with its
                      tools.
                    </p>
                  </div>

                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingFiles(true);
                    }}
                    onDragLeave={() => setIsDraggingFiles(false)}
                    onDrop={handleFileDrop}
                    className="at-subtle border p-3 transition"
                    style={
                      isDraggingFiles
                        ? { borderColor: "var(--accent-bg)" }
                        : undefined
                    }
                  >
                    <textarea
                      rows={4}
                      value={sourceContent}
                      onChange={(e) => setSourceContent(e.target.value)}
                      onPaste={(e) => {
                        if (e.clipboardData.files.length > 0) {
                          void readFilesAsAttachments(e.clipboardData.files);
                        }
                      }}
                      placeholder="Write anything, paste URLs, issue/doc refs, or paste/drop images & files…"
                      className="w-full resize-y bg-transparent text-sm focus:outline-none"
                    />

                    {sourceAttachments.length > 0 && (
                      <div className="at-border-subtle mt-2 flex flex-wrap gap-2 border-t pt-2">
                        {sourceAttachments.map((att) => (
                          <div
                            key={att.id}
                            className="at-surface relative flex items-center gap-2 border p-1.5 pr-7 text-xs"
                          >
                            {att.mimeType.startsWith("image/") ? (
                              <img
                                src={att.dataUrl}
                                alt={att.name}
                                className="h-10 w-10 object-cover"
                              />
                            ) : (
                              <FileText className="at-text-muted h-5 w-5" />
                            )}
                            <div className="max-w-36 truncate">
                              <div className="truncate font-medium">
                                {att.name}
                              </div>
                              <div className="at-text-muted text-[10px]">
                                {Math.max(1, Math.round(att.size / 1024))} KB
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setSourceAttachments((prev) =>
                                  prev.filter((x) => x.id !== att.id),
                                )
                              }
                              className="at-text-muted absolute top-1 right-1 p-0.5 hover:opacity-75"
                              aria-label={`Remove ${att.name}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="at-border-subtle mt-2 flex items-center justify-between border-t pt-2">
                      <div className="flex items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          multiple
                          accept="image/*,.pdf,.md,.txt,.json,.yaml,.yml,.csv"
                          onChange={handleFileChange}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
                        >
                          <Paperclip className="h-3.5 w-3.5" />
                          Attach files or images
                        </button>
                        <span className="at-text-muted hidden text-[11px] sm:inline">
                          or drag &amp; drop / paste
                        </span>
                      </div>

                      <button
                        type="button"
                        disabled={
                          !sourceContent.trim() &&
                          sourceAttachments.length === 0
                        }
                        onClick={() => void addDiscoverySource()}
                        className="at-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Send to Agent
                      </button>
                    </div>
                  </div>

                  {snapshot.sources.length > 0 &&
                    (() => {
                      const q = sourceSearch.trim().toLowerCase();
                      const filteredSources = snapshot.sources.filter((src) => {
                        if (
                          sourceKindFilter !== "all" &&
                          src.kind !== sourceKindFilter
                        )
                          return false;
                        if (q) {
                          const hay =
                            `${src.title} ${src.content} ${src.url ?? ""} ${src.kind}`.toLowerCase();
                          if (!hay.includes(q)) return false;
                        }
                        return true;
                      });
                      const kinds = Array.from(
                        new Set(snapshot.sources.map((s) => s.kind)),
                      );
                      return (
                        <div className="at-border-subtle mt-5 space-y-3 border-t pt-4">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="search"
                              value={sourceSearch}
                              onChange={(e) => setSourceSearch(e.target.value)}
                              placeholder={`Search ${snapshot.sources.length} sources…`}
                              className="at-input min-w-44 flex-1 px-2.5 py-1.5 text-xs"
                            />
                            <select
                              aria-label="Filter sources by kind"
                              value={sourceKindFilter}
                              onChange={(e) =>
                                setSourceKindFilter(e.target.value)
                              }
                              className="at-input px-2 py-1.5 font-mono text-xs uppercase"
                            >
                              <option value="all">
                                All kinds ({snapshot.sources.length})
                              </option>
                              {kinds.map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                            </select>
                          </div>
                          {filteredSources.length === 0 ? (
                            <p className="at-text-muted text-xs">
                              No matching sources.
                            </p>
                          ) : (
                            <ul className="space-y-3">
                              {filteredSources.map((src) => (
                                <li
                                  key={src.id}
                                  id={`source-${src.id}`}
                                  className="at-subtle scroll-mt-20 border p-3.5 text-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[13px] font-semibold">
                                      {src.title}
                                    </span>
                                    <span className="at-surface at-text-support border px-2 py-0.5 font-mono text-[10px] font-medium uppercase">
                                      {src.kind}
                                    </span>
                                  </div>
                                  {src.url && (
                                    <a
                                      href={src.url}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="mt-1 inline-flex items-center gap-1 hover:underline"
                                      style={{ color: "var(--accent-text)" }}
                                    >
                                      <Link2 className="h-3 w-3" />
                                      {src.url}
                                    </a>
                                  )}
                                  {src.content && (
                                    <div
                                      data-atelier-component="source-content"
                                      className="at-text-support mt-2 text-xs leading-relaxed"
                                    >
                                      <MarkdownViewer
                                        content={src.content}
                                        onNavigatePage={(slug) => {
                                          const target = snapshot.pages.find(
                                            (p) => p.slug === slug,
                                          );
                                          if (target) {
                                            navigateTo(target.phase, {
                                              kind: "page",
                                              slug: target.slug,
                                            });
                                          }
                                        }}
                                      />
                                    </div>
                                  )}
                                  {src.attachments &&
                                    src.attachments.length > 0 && (
                                      <div className="mt-2 flex flex-wrap gap-2">
                                        {src.attachments.map((att) =>
                                          att.mimeType.startsWith("image/") ? (
                                            <a
                                              key={att.id}
                                              href={att.dataUrl}
                                              target="_blank"
                                              rel="noreferrer"
                                              className="at-surface overflow-hidden border"
                                            >
                                              <img
                                                src={att.dataUrl}
                                                alt={att.name}
                                                className="h-24 w-32 object-cover"
                                              />
                                            </a>
                                          ) : (
                                            <a
                                              key={att.id}
                                              href={att.dataUrl}
                                              download={att.name}
                                              className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1"
                                            >
                                              <FileText className="at-text-muted h-3.5 w-3.5" />
                                              {att.name}
                                            </a>
                                          ),
                                        )}
                                      </div>
                                    )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })()}
                </div>
              )}

            {selectedView.kind === "artifact" &&
              selectedView.section === "decisions" &&
              activePhase === "discuss" &&
              (() => {
                const q = decisionSearch.trim().toLowerCase();
                const filteredDecisions = snapshot.decisions.filter((dec) => {
                  if (decisionFilter === "hard" && dec.reversalCost !== "hard")
                    return false;
                  if (
                    decisionFilter === "cheap" &&
                    dec.reversalCost !== "cheap"
                  )
                    return false;
                  if (decisionFilter === "stale" && dec.status !== "stale")
                    return false;
                  if (q) {
                    const hay =
                      `${dec.id} ${dec.title} ${dec.verdict} ${dec.rationale ?? ""}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                  }
                  return true;
                });
                return (
                  <div
                    id="section-decisions"
                    className="scroll-mt-20 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">
                        Living Decisions ({filteredDecisions.length}/
                        {snapshot.decisions.length})
                      </h3>
                      <div className="flex items-center gap-1">
                        {(["all", "hard", "cheap", "stale"] as const).map(
                          (f) => (
                            <button
                              key={f}
                              type="button"
                              onClick={() => setDecisionFilter(f)}
                              className={`px-2 py-1 text-[10px] font-semibold uppercase ${
                                decisionFilter === f
                                  ? "at-btn-primary"
                                  : "at-btn-secondary"
                              }`}
                            >
                              {f === "hard" ? "One-way" : f}
                            </button>
                          ),
                        )}
                      </div>
                    </div>
                    {snapshot.decisions.length > 0 && (
                      <input
                        type="search"
                        value={decisionSearch}
                        onChange={(e) => setDecisionSearch(e.target.value)}
                        placeholder="Search decisions by ID, title, verdict, or rationale…"
                        className="at-input w-full px-3 py-1.5 text-xs"
                      />
                    )}
                    {snapshot.decisions.length === 0 ? (
                      <p className="at-surface at-text-support border border-dashed p-5 text-xs">
                        No decisions recorded yet. Decisions are edited in place
                        with reversal-cost triage and dependency staleness
                        tracking.
                      </p>
                    ) : filteredDecisions.length === 0 ? (
                      <p className="at-surface at-text-muted border border-dashed p-5 text-xs">
                        No matching decisions.
                      </p>
                    ) : (
                      filteredDecisions.map((dec) => (
                        <div
                          key={dec.id}
                          id={`decision-${dec.id}`}
                          className="at-surface scroll-mt-20 border p-4"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold">
                              {dec.id}: {dec.title}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {dec.status === "stale" && (
                                <span
                                  className="inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: "var(--warn-subtle)",
                                    borderColor: "var(--warn-border)",
                                    color: "var(--warn-text)",
                                  }}
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  Stale
                                </span>
                              )}
                              <span
                                className="border px-2 py-0.5 text-[11px] font-medium"
                                style={
                                  dec.reversalCost === "hard"
                                    ? {
                                        backgroundColor: "var(--danger-subtle)",
                                        borderColor: "var(--danger-text)",
                                        color: "var(--danger-text)",
                                      }
                                    : {
                                        backgroundColor: "var(--bg-subtle)",
                                        borderColor: "var(--border-default)",
                                        color: "var(--text-support)",
                                      }
                                }
                              >
                                {dec.reversalCost === "hard"
                                  ? "One-way door"
                                  : "Cheap to reverse"}
                              </span>
                            </div>
                          </div>
                          <div className="mt-2 text-sm font-medium leading-relaxed">
                            <MarkdownViewer
                              content={dec.verdict}
                              inline
                              onNavigatePage={(slug) => {
                                const target = snapshot.pages.find(
                                  (p) => p.slug === slug,
                                );
                                if (target) {
                                  navigateTo(target.phase, {
                                    kind: "page",
                                    slug: target.slug,
                                  });
                                }
                              }}
                            />
                          </div>
                          {dec.rationale && (
                            <div className="at-text-support mt-1 text-xs leading-relaxed">
                              <MarkdownViewer
                                content={dec.rationale}
                                inline
                                onNavigatePage={(slug) => {
                                  const target = snapshot.pages.find(
                                    (p) => p.slug === slug,
                                  );
                                  if (target) {
                                    navigateTo(target.phase, {
                                      kind: "page",
                                      slug: target.slug,
                                    });
                                  }
                                }}
                              />
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                );
              })()}

            {selectedView.kind === "artifact" &&
              selectedView.section === "diagrams" &&
              activePhase === "model" &&
              (() => {
                const q = diagramSearch.trim().toLowerCase();
                const filteredDiagrams = phaseDiagrams.filter(
                  (d) =>
                    !q ||
                    `${d.title} ${d.description} ${d.kind}`
                      .toLowerCase()
                      .includes(q),
                );
                return (
                  <div id="section-diagrams" className="scroll-mt-20 space-y-4">
                    {phaseDiagrams.length > 1 && (
                      <input
                        type="search"
                        value={diagramSearch}
                        onChange={(e) => setDiagramSearch(e.target.value)}
                        placeholder={`Filter ${phaseDiagrams.length} diagrams…`}
                        className="at-input w-full px-3 py-1.5 text-xs"
                      />
                    )}
                    {filteredDiagrams.length === 0 ? (
                      <p className="at-surface at-text-muted border border-dashed p-5 text-xs">
                        No matching diagrams.
                      </p>
                    ) : (
                      filteredDiagrams.map((diag) => (
                        <div
                          key={diag.id}
                          id={`diagram-${diag.id}`}
                          className="scroll-mt-20"
                        >
                          <DiagramCanvas
                            diagram={diag}
                            comments={snapshot.comments}
                            onSelectTarget={selectTargetForComment}
                          />
                        </div>
                      ))
                    )}
                  </div>
                );
              })()}

            {selectedView.kind === "artifact" &&
              selectedView.section === "glossary" &&
              activePhase === "model" &&
              (() => {
                const areas = Array.from(
                  new Set(snapshot.glossary.map((t) => t.area)),
                ).sort();
                const q = glossarySearch.trim().toLowerCase();
                const filteredTerms = snapshot.glossary.filter((t) => {
                  if (
                    glossaryAreaFilter !== "all" &&
                    t.area !== glossaryAreaFilter
                  )
                    return false;
                  if (q) {
                    const hay =
                      `${t.term} ${t.area} ${t.definition} ${(t.aliases ?? []).join(" ")}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                  }
                  return true;
                });
                return (
                  <div
                    id="section-glossary"
                    className="at-surface scroll-mt-20 border p-5"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <BookOpen className="at-text-muted h-4 w-4" />
                        <h3 className="text-sm font-semibold">
                          Living Glossary ({filteredTerms.length}/
                          {snapshot.glossary.length})
                        </h3>
                      </div>
                    </div>
                    {snapshot.glossary.length > 0 && (
                      <div className="mb-3 flex flex-wrap items-center gap-2">
                        <input
                          type="search"
                          value={glossarySearch}
                          onChange={(e) => setGlossarySearch(e.target.value)}
                          placeholder="Search terms, aliases, or definitions…"
                          className="at-input min-w-44 flex-1 px-2.5 py-1.5 text-xs"
                        />
                        <select
                          aria-label="Filter glossary by bounded context area"
                          value={glossaryAreaFilter}
                          onChange={(e) =>
                            setGlossaryAreaFilter(e.target.value)
                          }
                          className="at-input px-2 py-1.5 text-xs"
                        >
                          <option value="all">
                            All areas ({snapshot.glossary.length})
                          </option>
                          {areas.map((a) => (
                            <option key={a} value={a}>
                              {a}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {snapshot.glossary.length === 0 ? (
                      <p className="at-text-support text-xs">
                        No terms yet. The agent adds terms via{" "}
                        <code>atelier upsert-glossary</code>.
                      </p>
                    ) : filteredTerms.length === 0 ? (
                      <p className="at-text-muted text-xs">
                        No matching terms.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {filteredTerms.map((t) => (
                          <div
                            key={t.id}
                            id={`term-${t.id}`}
                            className="at-subtle scroll-mt-20 border p-3 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-[13px] font-semibold">
                                {t.term}
                              </span>
                              <span className="at-surface at-text-support border px-2 py-0.5 font-mono text-[10px]">
                                {t.area}
                              </span>
                            </div>
                            <div
                              data-atelier-component="glossary-definition"
                              className="at-text-support mt-1 leading-relaxed"
                            >
                              <MarkdownViewer
                                content={t.definition}
                                inline
                                onNavigatePage={(slug) => {
                                  const target = snapshot.pages.find(
                                    (p) => p.slug === slug,
                                  );
                                  if (target) {
                                    navigateTo(target.phase, {
                                      kind: "page",
                                      slug: target.slug,
                                    });
                                  }
                                }}
                              />
                            </div>
                            {t.aliases && t.aliases.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                                <span className="at-text-muted">Aliases:</span>
                                {t.aliases.map((alias) => (
                                  <span
                                    key={alias}
                                    className="at-surface at-text-support border px-1.5 py-0.5 font-mono text-[10px]"
                                  >
                                    {alias}
                                  </span>
                                ))}
                              </div>
                            )}
                            {t.invariants && t.invariants.length > 0 && (
                              <ul className="at-text-support mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed">
                                {t.invariants.map((inv, idx) => (
                                  <li key={`${t.id}-inv-${idx}`}>
                                    <MarkdownViewer
                                      content={inv}
                                      inline
                                      onNavigatePage={(slug) => {
                                        const target = snapshot.pages.find(
                                          (p) => p.slug === slug,
                                        );
                                        if (target) {
                                          navigateTo(target.phase, {
                                            kind: "page",
                                            slug: target.slug,
                                          });
                                        }
                                      }}
                                    />
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

            {selectedView.kind === "artifact" &&
              selectedView.section === "plan" &&
              activePhase === "plan" && (
                <PlanExecutionPanel
                  plan={snapshot.plan}
                  onUpdated={() => void load()}
                />
              )}



            {selectedView.kind === "artifact" &&
              selectedView.section === "questions" && (
                <div id="section-questions" className="scroll-mt-20 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">
                      Open Questions ({openPhaseQuestions.length})
                    </h3>
                    {snapshot.decisions.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          navigateTo("discuss", {
                            kind: "artifact",
                            section: "decisions",
                          })
                        }
                        className="at-btn-secondary px-2.5 py-1 text-[11px] font-semibold"
                      >
                        View Living Decisions ({snapshot.decisions.length})
                      </button>
                    )}
                  </div>

                  {openPhaseQuestions.length === 0 ? (
                    <div className="at-surface at-text-support border border-dashed p-5 text-xs">
                      All questions in this phase are answered. Settled choices
                      are recorded in{" "}
                      <button
                        type="button"
                        onClick={() =>
                          navigateTo("discuss", {
                            kind: "artifact",
                            section: "decisions",
                          })
                        }
                        className="font-semibold underline"
                        style={{ color: "var(--accent-text)" }}
                      >
                        Living Decisions
                      </button>
                      .
                    </div>
                  ) : (
                    openPhaseQuestions.map((q) => (
                      <div
                        key={q.id}
                        id={`question-${q.id}`}
                        className="scroll-mt-20"
                      >
                        <QuestionCard
                          question={q}
                          onAnswered={() => void load()}
                        />
                      </div>
                    ))
                  )}

                  {answeredPhaseQuestions.length > 0 && (
                    <details className="at-surface border p-3 text-xs">
                      <summary className="at-text-support cursor-pointer font-semibold select-none">
                        Answered history ({answeredPhaseQuestions.length})
                      </summary>
                      <ul className="mt-3 space-y-2">
                        {answeredPhaseQuestions.map((q) => {
                          const chosenLabels = (
                            q.answer?.selectedOptionIds ?? []
                          ).map(
                            (id) =>
                              q.options.find((o) => o.id === id)?.label ?? id,
                          );
                          return (
                            <li key={q.id} className="at-subtle border p-2.5">
                              <div className="font-semibold">{q.title}</div>
                              {chosenLabels.length > 0 && (
                                <div className="at-text-support mt-1">
                                  Chosen:{" "}
                                  <span className="font-medium">
                                    {chosenLabels.join(", ")}
                                  </span>
                                </div>
                              )}
                              {q.answer?.freeText && (
                                <div className="at-text-muted mt-0.5 italic">
                                  “{q.answer.freeText}”
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  )}
                </div>
              )}
          </section>
        </main>

        <aside
          data-atelier-component="right-sidebar"
          data-self-dev-overlay={
            rightTab === "self-dev" && !rightCollapsed ? "true" : undefined
          }
          style={{ width: rightCollapsed ? 48 : rightWidth }}
          className="at-surface relative flex min-h-0 shrink-0 flex-col overflow-hidden border-l"
        >
          {!rightCollapsed && (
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

              {rightTab === "comments" && (
                <div
                  className="min-h-0 flex-1 overflow-y-auto p-4"
                  data-atelier-component="comment-composer"
                >
                  <div
                    className="flex items-center justify-between gap-2 border px-2.5 py-1.5 text-xs"
                    style={
                      selectedTarget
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
                      <span className="font-mono text-[10px] uppercase opacity-75">
                        {selectedTarget
                          ? `${selectedTarget.kind}: `
                          : "Target: "}
                      </span>
                      <span className="font-semibold">
                        {selectedTarget?.label ??
                          PHASE_CATALOG[activePhase].label}
                      </span>
                    </div>
                    {selectedTarget && (
                      <button
                        type="button"
                        onClick={() => setSelectedTarget(null)}
                        title="Clear target selection"
                        className="shrink-0 p-0.5 hover:opacity-70"
                        aria-label="Clear target"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <textarea
                    ref={commentTextareaRef}
                    rows={3}
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Write feedback, question, or instruction… (or highlight any text / press ⌘⇧A)"
                    className="at-input mt-2 w-full p-2 text-sm"
                  />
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
                        {queuedWorkspaceComments.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void flushComments("workspace")}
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
                          {visibleWorkspaceComments.map((c) => (
                            <CommentItem
                              key={c.id}
                              comment={c}
                              active={activeCommentId === c.id}
                              onHover={setHoveredCommentId}
                              onLocate={locateCommentOnPage}
                            />
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {rightTab === "inbox" &&
                (() => {
                  const q = inboxSearch.trim().toLowerCase();
                  const filteredInbox = snapshot.inbox.filter((item) => {
                    if (inboxFilter === "unread" && item.read) return false;
                    if (q && !item.summary.toLowerCase().includes(q))
                      return false;
                    return true;
                  });
                  return (
                    <div
                      className="min-h-0 flex-1 overflow-y-auto p-4"
                      data-atelier-component="inbox-panel"
                    >
                      <div className="mb-2.5 flex items-center justify-between">
                        <span className="at-text-support text-xs font-semibold tracking-wide uppercase">
                          Updates ({unreadInbox} unread)
                        </span>
                        <button
                          type="button"
                          onClick={() => void markInboxRead()}
                          className="text-[11px] font-medium hover:underline"
                          style={{ color: "var(--accent-text)" }}
                        >
                          Mark all read
                        </button>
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
                            <li
                              key={item.id}
                              className="border p-2.5 text-xs"
                              style={
                                item.read
                                  ? {
                                      backgroundColor: "var(--bg-subtle)",
                                      borderColor: "var(--border-subtle)",
                                      color: "var(--text-support)",
                                    }
                                  : {
                                      backgroundColor: "var(--accent-subtle)",
                                      borderColor: "var(--accent-bg)",
                                      color: "var(--text-default)",
                                    }
                              }
                            >
                              {item.summary}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })()}

              {rightTab === "self-dev" && snapshot.selfDev && (
                <SelfDevInspector
                  active={!rightCollapsed && rightTab === "self-dev"}
                  activePhase={activePhase}
                  frozen={uiFrozen}
                  selfDevComments={selfDevComments}
                  onToggleFreeze={() => setUiFrozen((f) => !f)}
                />
              )}
            </>
          )}
        </aside>
      </div>

      <CommentHighlightsLayer
        comments={snapshot.comments}
        activeCommentId={activeCommentId}
        hoveredCommentId={hoveredCommentId}
        selectedTarget={selectedTarget}
        viewKey={`${snapshot.activeInitiativeId}:${activePhase}:${selectedView.kind}:${selectedView.kind === "page" ? selectedView.slug : selectedView.kind === "artifact" ? selectedView.section : ""}`}
        onClickMark={focusCommentInSidebar}
      />

      <TextSelectionCommenter
        disabled={
          regionCaptureOpen ||
          uiFrozen ||
          newInitOpen ||
          Boolean(pendingConfirm)
        }
        activePhase={activePhase}
        selfDev={snapshot.selfDev}
        onSubmitted={(targetMode) => {
          openRightTab(targetMode === "self-dev" ? "self-dev" : "comments");
          void load();
        }}
      />

      <RegionCommentOverlay
        active={regionCaptureOpen}
        activePhase={activePhase}
        selfDev={snapshot.selfDev}
        onSubmitted={(targetMode) => {
          openRightTab(targetMode === "self-dev" ? "self-dev" : "comments");
          void load();
        }}
        onClose={() => setRegionCaptureOpen(false)}
      />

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
                if (action) void action();
              },
            }
          : {})}
        confirmLabel={pendingConfirm?.confirmLabel ?? "Delete"}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const action = pendingConfirm?.onConfirm;
          setPendingConfirm(null);
          if (action) void action();
        }}
      />

      {validationOpen && (() => {
        const activeValidation = validationReport ?? snapshot.validation;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div
              data-atelier-component="validation-modal"
              className="at-surface flex max-h-[82vh] w-full max-w-2xl flex-col border shadow-xl"
            >
              <div className="at-border-subtle flex items-center justify-between border-b px-5 py-3.5">
                <div>
                  <h3 className="text-sm font-bold">
                    Workspace &amp; Diagram Integrity
                  </h3>
                  <p className="at-text-muted text-xs">
                    {activeValidation.summary.pageCount} pages ·{" "}
                    {activeValidation.summary.diagramCount} standalone diagrams ·{" "}
                    {activeValidation.summary.inlineMermaidCount} inline Mermaid blocks ·{" "}
                    {activeValidation.summary.errorCount} errors ·{" "}
                    {activeValidation.summary.warningCount} warnings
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
                  {activeValidation.issues.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        void requestValidationFix();
                        setValidationOpen(false);
                      }}
                      className="at-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
                    >
                      <Sparkles className="h-3 w-3" />
                      Fix with Agent
                    </button>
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
                      All pages, cross-document links, templates, SVG geometries, and
                      Mermaid v11 diagrams passed integrity validation.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {activeValidation.issues.map((issue, idx) => {
                      const pageSlug = issue.artifactId.startsWith("page:")
                        ? issue.artifactId.slice("page:".length)
                        : null;
                      const diagramId = issue.artifactId.startsWith("diagram:")
                        ? issue.artifactId.slice("diagram:".length)
                        : null;
                      const targetPage = pageSlug
                        ? snapshot.pages.find((p) => p.slug === pageSlug)
                        : null;
                      const targetDiagram = diagramId
                        ? snapshot.diagrams.find((d) => d.id === diagramId)
                        : null;
                      const isError = issue.severity === "error";
                      return (
                        <div
                          key={`${issue.code}-${issue.location}-${idx}`}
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
                                  navigateTo(targetPage.phase, {
                                    kind: "page",
                                    slug: targetPage.slug,
                                  });
                                  setValidationOpen(false);
                                }}
                                className="at-btn-secondary px-2 py-0.5 text-[11px] font-semibold"
                              >
                                Open Page
                              </button>
                            )}
                            {targetDiagram && (
                              <button
                                type="button"
                                onClick={() => {
                                  navigateTo(targetDiagram.phase, {
                                    kind: "artifact",
                                    section: "diagrams",
                                  });
                                  setValidationOpen(false);
                                }}
                                className="at-btn-secondary px-2 py-0.5 text-[11px] font-semibold"
                              >
                                Open Diagrams
                              </button>
                            )}
                          </div>
                          <p className="mt-1 text-[var(--text-default)]">
                            {issue.message}
                          </p>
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
        );
      })()}

      {newInitOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          data-atelier-component="new-initiative-modal"
        >
          <div className="at-surface w-full max-w-lg space-y-4 border p-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold">Start New Initiative</h2>
                <p className="at-text-support text-xs">
                  Instantiates phases, front pages, completion criteria, and
                  starter documents from the chosen Playbook.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewInitOpen(false)}
                className="at-btn-secondary flex h-7 w-7 items-center justify-center"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block space-y-1">
                <span className="at-text-muted block font-semibold uppercase">
                  Playbook
                </span>
                <select
                  value={newInitPlaybookId || snapshot.playbook.id}
                  onChange={(e) => setNewInitPlaybookId(e.target.value)}
                  className="at-input w-full px-2.5 py-1.5 text-xs font-medium"
                >
                  {snapshot.playbooks.map((pb) => (
                    <option key={pb.id} value={pb.id}>
                      {pb.name} ({pb.phases.length} phases,{" "}
                      {pb.templates.length} templates)
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="at-text-muted block font-semibold uppercase">
                  Initiative Title
                </span>
                <input
                  type="text"
                  value={newInitTitle}
                  onChange={(e) => setNewInitTitle(e.target.value)}
                  placeholder="e.g. Multi-tenant billing ledger"
                  className="at-input w-full px-2.5 py-1.5 text-xs"
                />
              </label>

              <label className="block space-y-1">
                <span className="at-text-muted block font-semibold uppercase">
                  Goal (optional)
                </span>
                <textarea
                  rows={2}
                  value={newInitGoal}
                  onChange={(e) => setNewInitGoal(e.target.value)}
                  placeholder="What outcome are we trying to achieve?"
                  className="at-input w-full p-2.5 text-xs"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewInitOpen(false)}
                className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!newInitTitle.trim()}
                onClick={() => void handleStartInitiative()}
                className="at-btn-primary px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Create Initiative
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

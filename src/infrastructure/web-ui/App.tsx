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
  User,
  X,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type ArtifactDriftNode,
  type CommentTarget,
  commentAnchorStatus,
  type DocsExplorerReport,
  driftToReconcile,
  listArchivables,
  localNameOf,
  type PhaseId,
  resolvePageTemplate,
  type SearchHit,
  suggestIteration,
  type ValidationReport,
} from "../../model/index.ts";
import type { PersonHere } from "../protocol/access.ts";
import { ACCESS_PAGE } from "../protocol/access.ts";
import { keepSame } from "../protocol/changes.ts";
import type { ClientVersion } from "../protocol/client-version.ts";
import {
  findPage,
  type NavigationState,
  type PhaseViewTarget,
  resolveNavigationState,
} from "../shared/navigation.ts";
import { mayDo } from "./access/may-do.ts";
import { PeopleHere } from "./access/PeopleHere.tsx";
import { refreshSession, useMe } from "./access/session.ts";
import { AgentChoice, WithAgentChoice } from "./agents/AgentChoice.tsx";
import { AgentsView } from "./agents/AgentsView.tsx";
import {
  archivePages,
  type ClientSnapshot,
  clearInbox,
  deleteInboxItem,
  deleteInitiative,
  emitSignal,
  fetchDocsExplorer,
  fetchInitiatives,
  fetchSnapshot,
  fetchValidation,
  InitiativeNotFound,
  isStaticReadOnlyMode,
  markInboxRead,
  movePage,
  NoInitiative,
  openInitiative,
  patchInitiative,
  postComment,
  savePage,
  sendQueuedComments,
  type ToUnarchive,
  takePreloaded,
  VersionsDiffer,
} from "./api.ts";
import {
  currentAddress,
  currentPath,
  writeAddress,
} from "./browser-address.ts";
import {
  followVersion,
  isSuccessor,
  startWithVersion,
} from "./client-updates.ts";
import { ConfirmDialog } from "./components/ConfirmDialog.tsx";
import { GlobalSearchModal } from "./components/GlobalSearchModal.tsx";
import { PhaseOutline } from "./components/PhaseOutline.tsx";
import { useDraft, useWarnBeforeLeaving } from "./drafts.ts";
import {
  listSidebarViews,
  resolveBlock,
  resolvePlaybookViews,
  resolveSidebarView,
  useExtensions,
} from "./extending/block-registry.ts";
import { MissingScreen } from "./extending/MissingScreen.tsx";
import { forgetWaiting, lightUp, updateAndCompare } from "./light-up.ts";
import { oneAtATime } from "./one-at-a-time.ts";
import { scrollToElement, stopScrolling } from "./scroll-to.ts";
import { shortcut } from "./shortcut.ts";
import { getShownId, getShownInitiative } from "./shown-initiative.ts";
import { AgentActivityBar } from "./signals/AgentActivityBar.tsx";
import {
  CommentHighlightsLayer,
  resolveTargetElement,
} from "./signals/CommentHighlightsLayer.tsx";
import { CommentItem } from "./signals/CommentItem.tsx";
import { CommentThread, threadsOf } from "./signals/CommentThread.tsx";
import { InboxItem } from "./signals/InboxItem.tsx";
import { isFromOthers, OtherComments } from "./signals/OtherComments.tsx";
import { RegionCommentOverlay } from "./signals/RegionCommentOverlay.tsx";
import { SelfDevInspector } from "./signals/SelfDevInspector.tsx";
import { TextSelectionCommenter } from "./signals/TextSelectionCommenter.tsx";
import { onlyWaitsForSender, WaitingWork } from "./signals/WaitingWork.tsx";
import { openSocket } from "./socket.ts";
import { usePersistedState } from "./ui-storage.ts";
import { ArchiveDialog } from "./workspace/ArchiveDialog.tsx";
import { DeletePagesDialog } from "./workspace/DeletePagesDialog.tsx";
import { DocsView } from "./workspace/DocsView.tsx";
import {
  type FoundInitiatives,
  InitiativeNotFoundScreen,
} from "./workspace/InitiativeNotFoundScreen.tsx";
import { IterationsView } from "./workspace/IterationsView.tsx";
import {
  FirstInitiative,
  NewInitiativeDialog,
} from "./workspace/NewInitiative.tsx";
import { PageCard } from "./workspace/PageCard.tsx";
import { ReconcileDialog } from "./workspace/ReconcileDialog.tsx";
import { UnarchiveDialog } from "./workspace/UnarchiveDialog.tsx";
import { UpgradeScreen } from "./workspace/UpgradeScreen.tsx";

function phaseLabelOf(snapshot: ClientSnapshot, phaseId: PhaseId): string {
  return (
    snapshot.playbook.phases.find((p) => p.id === phaseId)?.label ?? phaseId
  );
}

/** Where the main part scrolls to once the next view is there. */
type Arrival =
  | { readonly top: number }
  | {
      readonly at: () => Element | null | undefined;
      readonly block?: "center";
    };

const arriveAt = (anchor: string | undefined): Arrival =>
  anchor ? { at: () => document.getElementById(anchor) } : { top: 0 };

const MAIN = "atelier-main-content";

/** The rows of the sidebar for what changed without being on the screen. */
function rowsOfChanges(
  before: ClientSnapshot,
  after: ClientSnapshot,
  view: PhaseViewTarget,
): readonly Element[] {
  const earlier = new Map(before.pages.map((p) => [p.slug, p]));
  const pages = after.pages.filter(
    (p) =>
      earlier.get(p.slug) !== p &&
      !(view.kind === "page" && view.slug === p.slug),
  );
  const views = listSidebarViews().filter(
    ({ id, collection }) =>
      collection !== undefined &&
      before.records[collection] !== after.records[collection] &&
      !(view.kind === "sidebar-view" && view.viewId === id),
  );
  return [
    ...pages.map((p) => `page:${p.slug}`),
    ...views.map((v) => `view:${v.id}`),
  ].flatMap((name) => [
    ...document.querySelectorAll(
      `[data-atelier-outline="${CSS.escape(name)}"]`,
    ),
  ]);
}

export function App() {
  const me = useMe();
  useExtensions();
  const [preloaded] = useState(takePreloaded);
  const [snapshot, setSnapshot] = useState<ClientSnapshot | null>(
    preloaded?.snapshot ?? null,
  );
  const [commentAgent, setCommentAgent] = useState("");
  const [versionsDiffer, setVersionsDiffer] = useState<VersionsDiffer | null>(
    null,
  );
  /** Set if the workspace has no initiative. */
  const [withoutInitiative, setWithoutInitiative] =
    useState<FoundInitiatives | null>(null);
  /** Set if the address names an initiative that is not there. */
  const [notFound, setNotFound] = useState<{
    readonly message: string;
    readonly initiatives: FoundInitiatives["initiatives"];
  } | null>(null);
  const [docsReport, setDocsReport] = useState<DocsExplorerReport | null>(
    preloaded?.docs ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  /** `initiative` is the one that `view` was chosen for. */
  const [nav, setNav] = useState<
    NavigationState & { readonly initiative?: string }
  >(() =>
    preloaded
      ? {
          ...resolveNavigationState(currentAddress(), preloaded.snapshot),
          initiative: preloaded.snapshot.initiative.id,
        }
      : { phase: "", view: { kind: "initiative-home" } },
  );
  const shown = useRef({ snapshot, docsReport, nav });
  shown.current = { snapshot, docsReport, nav };
  const arrival = useRef<Arrival | null>(
    isSuccessor() ? null : arriveAt(currentAddress()?.anchor),
  );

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
  const [unanchoredComments, setUnanchoredComments] = useState<
    readonly string[]
  >([]);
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
    useState<ValidationReport | null>(null);
  const [validationOpen, setValidationOpen] = useState(false);
  const [validating, setValidating] = useState(false);
  const [playbookDialog, setPlaybookDialog] = useState<
    ((close: () => void) => ReactNode) | null
  >(null);
  const [reconcilePreview, setReconcilePreview] = useState<{
    readonly targetLabel: string;
    readonly phase: PhaseId;
    readonly targetId: string;
    readonly driftedPages: readonly ArtifactDriftNode[];
  } | null>(null);
  const [archiving, setArchiving] = useState<{
    readonly pages?: readonly string[];
  } | null>(null);
  const [unarchiving, setUnarchiving] = useState<ToUnarchive | null>(null);
  const [deleting, setDeleting] = useState<{
    readonly pages: readonly string[];
    /** Phases that are hidden afterwards. */
    readonly phases?: readonly string[];
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    readonly title: string;
    readonly description: string;
    readonly primaryLabel?: string;
    readonly onPrimary?: (agent: string) => Promise<void> | void;
    /** Set if the primary action sends work to an agent. */
    readonly choosesAgent?: boolean;
    readonly confirmLabel?: string;
    readonly onConfirm?: () => Promise<void> | void;
  } | null>(null);
  const [confirmAgent, setConfirmAgent] = useState("");

  // New Initiative & New Page modals
  const [newInitiativeOpen, setNewInitiativeOpen] = useState(false);
  const [newPagePhase, setNewPagePhase] = useState<PhaseId | null>(null);
  const [newPageParentSlug, setNewPageParentSlug] = useState<string | null>(
    null,
  );
  const [newPageTemplateId, setNewPageTemplateId] = useState("");
  const [newPageTitle, setNewPageTitle] = useState("");
  const [newPageSummary, setNewPageSummary] = useState("");
  useWarnBeforeLeaving(
    newPagePhase !== null && Boolean(newPageTitle || newPageSummary),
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

  const loadNow = useCallback(async () => {
    try {
      const [snap, docs] = await Promise.all([
        fetchSnapshot(currentAddress()?.initiative),
        fetchDocsExplorer().catch(() => null),
      ]);
      // The user switched while this was loading, and a newer load is on its way.
      if (
        getShownInitiative() !== null &&
        getShownInitiative() !== localNameOf(snap.initiative)
      )
        return;
      const { id } = snap.initiative;
      const before = shown.current;
      const nextNav = keepSame<typeof nav>(before.nav, {
        ...resolveNavigationState(
          before.nav.initiative === id ? before.nav : currentAddress(),
          snap,
        ),
        initiative: id,
      });
      const show = () => {
        setSnapshot(snap);
        if (docs) setDocsReport(docs);
        setNav(nextNav);
        setError(null);
        setNotFound(null);
        setVersionsDiffer(null);
        setWithoutInitiative(null);
      };
      const root = document.getElementById("root");
      const isUpdate =
        before.snapshot !== null &&
        nextNav === before.nav &&
        (snap !== before.snapshot || (docs && docs !== before.docsReport));
      if (!isUpdate || !root || !before.snapshot) {
        show();
        return;
      }
      lightUp([
        ...updateAndCompare(root, show),
        ...rowsOfChanges(before.snapshot, snap, nextNav.view),
      ]);
    } catch (err) {
      if (err instanceof NoInitiative) {
        const found = await fetchInitiatives().catch(() => null);
        if (found?.initiatives.length === 0) {
          setWithoutInitiative(found);
          setSnapshot(null);
          setVersionsDiffer(null);
        }
        return;
      }
      if (err instanceof InitiativeNotFound) {
        const found = isStaticReadOnlyMode()
          ? null
          : await fetchInitiatives().catch(() => null);
        setNotFound({
          message: err.message,
          initiatives: found?.initiatives ?? [],
        });
        setVersionsDiffer(null);
        return;
      }
      if (err instanceof VersionsDiffer) {
        setVersionsDiffer(err);
        return;
      }
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  const [load] = useState(() => oneAtATime(loadNow));

  const [people, setPeople] = useState<readonly PersonHere[]>([]);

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
    const socket = openSocket("/api/events", (data) => {
      const event = JSON.parse(data) as {
        readonly type: string;
        readonly clientVersion?: ClientVersion | null;
        readonly people?: readonly PersonHere[];
      };
      if (event.people) setPeople(event.people);
      if (event.type === "people-changed") return;
      if (event.type === "access-changed") {
        void refreshSession().catch(() => {});
      }
      const { clientVersion } = event;
      const isFirst = event.type === "connected" && !connectedBefore;
      if (isFirst) {
        connectedBefore = true;
        startWithVersion(clientVersion ?? null);
      }
      if (clientVersion) void followVersion(clientVersion);
      if (!isFirst) void load();
    });
    return socket.close;
  }, [load]);

  // The back button, and links to addresses of Atelier
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const address = currentAddress();
      // Back leads to where somebody was, and a link to what it names.
      const top = event.isTrusted && places.current.get(window.location.href);
      arrival.current =
        typeof top === "number" ? { top } : arriveAt(address?.anchor);
      const id = snapshot?.initiative.id;
      if (!id || (address?.initiative && address.initiative !== id)) {
        void load();
        return;
      }
      setNotFound(null);
      setNav({ ...resolveNavigationState(address, snapshot), initiative: id });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [snapshot, load]);

  /** How far the main part was scrolled at each address. */
  const places = useRef(new Map<string, number>());
  const lastView = useRef<PhaseViewTarget | null>(null);
  const isReady = snapshot !== null && nav.initiative !== undefined;
  useLayoutEffect(() => {
    const to = arrival.current;
    if (!isReady || !to) return;
    arrival.current = null;
    forgetWaiting();
    stopScrolling();
    const isOtherView =
      keepSame(lastView.current, nav.view) !== lastView.current;
    lastView.current = nav.view;
    const main = document.getElementById(MAIN);
    if (main && ("top" in to || isOtherView)) {
      main.scrollTop = "top" in to ? to.top : 0;
    }
    if ("at" in to) scrollToElement(to.at, to);
  }, [nav, isReady]);

  // The address always names the initiative, also after `/` or if its id changed.
  useEffect(() => {
    if (nav.initiative && !notFound) {
      writeAddress(nav, nav.initiative, "replace");
    }
  }, [nav, notFound]);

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
      const from = shown.current.nav.view;
      const isTabOfSame =
        view.kind === "iterations" &&
        from.kind === "iterations" &&
        view.iterationId === from.iterationId &&
        !view.pageSlug &&
        !from.pageSlug;
      arrival.current = isTabOfSame ? null : arriveAt(anchor);
      setNav((prev) => {
        const next = {
          phase: phase ?? prev.phase,
          view,
          ...(anchor ? { anchor } : {}),
          ...(prev.initiative ? { initiative: prev.initiative } : {}),
        };
        if (prev.initiative) writeAddress(next, prev.initiative);
        return next;
      });
    },
    [compact],
  );

  /** After the tab got another initiative to show. */
  const showInitiative = useCallback(async () => {
    writeAddress(
      { phase: "", view: { kind: "initiative-home" } },
      getShownId() ?? "",
    );
    await load();
  }, [load]);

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
    nav.phase || snapshot?.initiative.enabledPhases[0] || "default";

  /** A reply is about the same place as the first comment. */
  const comments = snapshot?.comments;
  const firstComments = useMemo(
    () => comments?.filter((c) => !c.replyTo) ?? [],
    [comments],
  );

  const activePage = useMemo(() => {
    if (!snapshot || nav.view.kind !== "page") return null;
    const slug = nav.view.slug;
    return snapshot.pages.find((p) => p.slug === slug) ?? null;
  }, [snapshot, nav.view]);

  const activePageTemplate = useMemo(() => {
    if (!snapshot || !activePage) return null;
    return resolvePageTemplate(activePage.pageType, snapshot.templates);
  }, [snapshot, activePage]);

  if (versionsDiffer && !snapshot) {
    return <UpgradeScreen problem={versionsDiffer} />;
  }
  if (withoutInitiative && !snapshot) {
    return (
      <FirstInitiative
        playbooks={withoutInitiative.playbooks}
        refused={withoutInitiative.refusedInitiatives}
        onCreated={showInitiative}
      />
    );
  }

  if (notFound) return <InitiativeNotFoundScreen {...notFound} />;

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
        Loading…
      </div>
    );
  }

  const readOnly = isStaticReadOnlyMode();
  const canWrite = mayDo("write");
  const canComment = mayDo("comment");
  const enabledPhases = snapshot.initiative.enabledPhases;
  const playbookViews = resolvePlaybookViews(snapshot.playbook.id);

  // Separate workspace comments vs Self-Dev comments
  const isSelfDevComment = (c: (typeof snapshot.comments)[number]) =>
    c.target.kind === "ui-element" || c.context?.selfDev === true;
  const workspaceComments = snapshot.comments.filter(
    (c) => !isSelfDevComment(c),
  );
  const selfDevComments = snapshot.comments.filter(isSelfDevComment);
  const queuedWorkspaceComments = workspaceComments.filter(
    (c) =>
      c.status === "queued" &&
      c.author === "human" &&
      !isFromOthers(snapshot, c),
  );
  const queuedCount = queuedWorkspaceComments.length;
  const unreadInbox = snapshot.inbox.filter((i) => !i.read).length;

  const activeSignals = snapshot.signals.filter(
    (s) =>
      s.status === "claimed" ||
      (s.status === "ready" && !onlyWaitsForSender(s)),
  );
  const latestDoneSignal =
    [...snapshot.signals]
      .filter((s) => s.status === "done" && s.finishedAt)
      .sort((a, b) =>
        (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""),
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

  const settledCount = suggestIteration(snapshot).length;
  const toReconcile = driftToReconcile(snapshot.drift);
  const archivables = listArchivables(snapshot);
  const canArchive =
    canWrite && archivables.some((a) => !a.missing || mayDo("decide"));
  const archiveProps = canArchive
    ? {
        onArchive: (page?: string) =>
          setArchiving(page === undefined ? {} : { pages: [page] }),
      }
    : {};

  /** Also finds a page that is in an iteration now. */
  const openPage = (slug: string) => {
    const found = findPage(slug, snapshot);
    if (found) navigate(found.view, found.phase || activePhase);
  };

  const hidePhases = (phases: readonly PhaseId[]) =>
    patchInitiative({
      enabledPhases: enabledPhases.filter((p) => !phases.includes(p)),
    });

  const togglePhase = async (phase: PhaseId) => {
    const has = enabledPhases.includes(phase);
    const next = has
      ? enabledPhases.filter((p) => p !== phase)
      : [...enabledPhases, phase];
    await patchInitiative({ enabledPhases: next });
    if (!has) {
      navigate({ kind: "phase-cover", phase }, phase);
    }
    await load();
  };

  const switchInitiative = (id: string) => {
    const next = snapshot.initiatives.find((i) => i.id === id);
    if (!next || id === snapshot.initiative.id) {
      navigate({ kind: "initiative-home" });
      return;
    }
    setCompactPanel(null);
    void openInitiative(next).then(showInitiative);
  };

  const openElsewhere =
    snapshot.openInitiativeId !== snapshot.initiative.id &&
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
        urlPath: currentPath(),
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
    const slug =
      t.kind === "text-selection"
        ? t.textSelection?.pageSlug
        : t.kind === "page" || t.kind === "section"
          ? t.id.replace(/^page:/, "").split("#")[0]
          : undefined;
    if (slug) {
      const cover = { kind: "phase-cover", phase: comment.phase } as const;
      const { view, phase } =
        findPage(slug, snapshot) ??
        resolveNavigationState({ phase: comment.phase, view: cover }, snapshot);
      navigate(view, phase || comment.phase);
    } else {
      const matchingView = listSidebarViews().find(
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

    const find = () =>
      (t.kind === "text-selection" &&
        document.querySelector(
          `mark[data-comment-id="${CSS.escape(comment.id)}"]`,
        )) ||
      resolveTargetElement(t);
    // After a move to another view, it is only there once that is drawn.
    if (arrival.current) arrival.current = { at: find, block: "center" };
    else scrollToElement(find, { block: "center" });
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

  /** Without an id, it is a block of the template: its own, or one of the Playbook. */
  const renderBlock = (block: string, from?: string) => {
    if (!activePage || !activePageTemplate) return null;
    const { playbook = snapshot.playbook.id } = activePageTemplate;
    const BlockComponent = from
      ? resolveBlock(from, block)
      : (resolveBlock(playbook, block) ??
        resolveBlock(snapshot.playbook.id, block));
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
        onNavigatePage={openPage}
        onNavigateView={openView}
        onReload={() => void load()}
      />
    );
  };

  const openView = (viewId: string, anchor?: string) =>
    navigate({ kind: "sidebar-view", viewId }, activePhase, anchor);

  const handleSelectSearchHit = (hit: SearchHit) => {
    setSearchOpen(false);
    if (hit.kind === "docs" && hit.docsPath) {
      navigate(
        { kind: "docs", docPath: hit.docsPath },
        activePhase,
        hit.anchorId,
      );
    } else if ((hit.kind === "page" || hit.kind === "record") && hit.pageSlug) {
      navigate({ kind: "page", slug: hit.pageSlug }, hit.phase, hit.anchorId);
    } else if (hit.kind === "iteration" && hit.anchorId) {
      const [iterId, slug] = hit.anchorId.split(":");
      navigate({
        kind: "iterations",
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
                {snapshot.initiative.title}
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
            <PeopleHere people={people} />
            <button
              type="button"
              onClick={() => {
                setSearchDocPrefix(undefined);
                setSearchOpen(true);
              }}
              title={`Search this initiative and the documentation (${shortcut("K")})`}
              className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <Search className="h-3.5 w-3.5" />
              Search
              <kbd className="at-subtle border px-1 py-0.5 font-mono text-[10px] font-medium">
                {shortcut("K")}
              </kbd>
            </button>

            <button
              type="button"
              data-atelier-component="header-validation-action"
              onClick={() => setValidationOpen(true)}
              title={
                valErrors > 0
                  ? `${valErrors} errors and ${valWarnings} warnings`
                  : valWarnings > 0
                    ? `Warnings: ${valWarnings}`
                    : "No problems in the pages, links, and records"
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
                  ? `${valErrors} ${valErrors === 1 ? "error" : "errors"}`
                  : valWarnings > 0
                    ? `${valWarnings} ${valWarnings === 1 ? "warning" : "warnings"}`
                    : "Valid"}
              </span>
            </button>

            {toReconcile.length > 0 && (
              <button
                type="button"
                data-atelier-component="header-drift-action"
                onClick={() => {
                  setReconcilePreview({
                    targetLabel: snapshot.initiative.title,
                    phase: activePhase,
                    targetId: "initiative-drift",
                    driftedPages: toReconcile,
                  });
                }}
                title={`${toReconcile.length} pages or records are drifted. Reconcile them, or ask an agent to do it.`}
                className="inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-xs font-semibold transition hover:opacity-90"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{toReconcile.length} drifted · Reconcile</span>
              </button>
            )}

            {canWrite && archivables.some((a) => !a.missing) && (
              <button
                type="button"
                data-atelier-component="header-archive"
                onClick={() => setArchiving({})}
                className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
              >
                Archive{settledCount > 0 && ` (${settledCount})`}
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

      {snapshot.initiative.playbookId !== snapshot.playbook.id && (
        <p role="alert" className="at-border-subtle border-b px-4 py-2 text-xs">
          The Playbook "{snapshot.initiative.playbookId}" is not loaded, so you
          can read this initiative but not change it. Fix the extension that
          provides it, then restart Atelier.
        </p>
      )}
      {!readOnly &&
        snapshot.refusedInitiatives.map((r) => (
          <p
            key={r.id}
            role="alert"
            className="at-border-subtle border-b px-4 py-2 text-xs"
          >
            {r.reason}
          </p>
        ))}
      {openElsewhere && !readOnly && (
        <div
          role="status"
          className="at-border-subtle flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs"
          data-atelier-component="open-elsewhere"
        >
          <span>
            "{openElsewhere.title}" was opened somewhere else. This tab still
            shows "{snapshot.initiative.title}".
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
            // What it saves on this machine belongs to one initiative.
            key={snapshot.initiative.id}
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
                title: `Hide "${phaseLabelOf(snapshot, phase)}"?`,
                description:
                  "This hides the phase in this initiative. Its pages are kept, and you can show it again at any time.",
                confirmLabel: "Hide phase",
                onConfirm: async () => {
                  await togglePhase(phase);
                },
              });
            }}
            onDeletePage={(slug) => setDeleting({ pages: [slug] })}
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
            onReconcilePhase={(phase) => {
              const label = phaseLabelOf(snapshot, phase);
              const driftedPages = snapshot.drift.nodes.filter(
                (n) => n.kind === "page" && n.phase === phase && n.drifted,
              );
              setReconcilePreview({
                targetLabel: label,
                phase,
                targetId: phase,
                driftedPages,
              });
            }}
            onReconcilePage={(slug) => {
              const page = snapshot.pages.find((p) => p.slug === slug);
              if (!page) return;
              const driftedPages = snapshot.drift.nodes.filter(
                (n) => n.id === `page:${slug}` && n.drifted,
              );
              setReconcilePreview({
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
                description: `An agent puts the ${pages.length} pages together in "${first?.title ?? pages[0]}", without repeating anything. It also changes the links to the other pages, and then deletes those pages.`,
                primaryLabel: `Merge ${pages.length} pages`,
                choosesAgent: true,
                onPrimary: async (agent) => {
                  await emitSignal({
                    signalTarget: "workspace",
                    tasks: [
                      {
                        action: "update-page",
                        ...(agent ? { chosenAgent: agent } : {}),
                        phase: first?.phase ?? activePhase,
                        target: {
                          kind: "page",
                          id: pages[0] ?? "merge",
                          label: first?.title ?? pages[0] ?? "Merge pages",
                        },
                        message: `Merge the pages ${pages.join(", ")} into "${pages[0]}", without repeating anything. Change the links to the other pages, delete those pages, and run \`atelier validate --strict\`.`,
                        metadata: { mergeSlugs: pages },
                      },
                    ],
                  });
                  await load();
                },
              });
            }}
            onBatchDelete={({ pages, phases }) => {
              if (pages.length > 0) {
                setDeleting({ pages, phases });
                return;
              }
              setPendingConfirm({
                title: `Delete ${phases.length} optional phase${phases.length === 1 ? "" : "s"}?`,
                description:
                  "This hides the selected phases in this initiative. Their pages are kept, and you can show the phases again at any time.",
                confirmLabel: `Delete (${phases.length})`,
                onConfirm: async () => {
                  await hidePhases(phases);
                  await load();
                },
              });
            }}
            onSwitchInitiative={switchInitiative}
            onCreateInitiative={() => {
              setNewInitiativeOpen(true);
            }}
            onDeleteInitiative={(id) => {
              const target = snapshot.initiatives.find((i) => i.id === id);
              setPendingConfirm({
                title: `Delete initiative "${target?.title ?? id}"?`,
                description:
                  "This deletes the initiative for good, with all of its pages, records, and comments, and what Atelier keeps about it on this machine, such as what its agents cost and did.",
                confirmLabel: "Delete initiative",
                onConfirm: async () => {
                  await deleteInitiative(id);
                  if (id === snapshot.initiative.id) {
                    window.history.replaceState({}, "", "/");
                  }
                  await load();
                },
              });
            }}
          />

          {/* Sidebar Footer: Theme and signals */}
          <div
            className="at-border-subtle shrink-0 border-t p-2.5"
            data-atelier-component="sidebar-footer"
          >
            {me && (
              <a
                href={ACCESS_PAGE}
                title={`Keys and people. You are signed in as ${me.name}`}
                className={`at-btn-secondary mb-1.5 flex items-center gap-1.5 py-1.5 text-xs font-semibold ${
                  sidebarCollapsed ? "justify-center px-1" : "px-2.5"
                }`}
              >
                <User className="h-3.5 w-3.5 shrink-0" />
                {!sidebarCollapsed && (
                  <span className="truncate">{me.name}</span>
                )}
              </a>
            )}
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
                  title="Signals that are not done yet"
                  className="border px-2 py-1.5 font-mono text-[10px] font-semibold"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  {activeSignals.length} not done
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
        {/* Without `relative`, hidden labels in it make the whole app scroll. */}
        <main
          id={MAIN}
          hidden={compact && compactPanel !== null}
          tabIndex={-1}
          onScroll={(event) =>
            places.current.set(
              window.location.href,
              event.currentTarget.scrollTop,
            )
          }
          className="relative min-w-0 flex-1 overflow-y-auto p-3 [scroll-padding-top:0.75rem] [scrollbar-gutter:stable] sm:p-6"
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
                {snapshot.initiative.title}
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
                        (nav.view.taskId
                          ? "Task"
                          : (snapshot.agents?.catalog.roles.find(
                              (r) =>
                                nav.view.kind === "agents" &&
                                r.id === nav.view.roleId,
                            )?.name ?? nav.view.roleId))}
                    </span>
                  </>
                ) : (
                  <span className="font-semibold">Agents</span>
                ))}
              {nav.view.kind === "iterations" && (
                <span className="font-semibold">Iterations</span>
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
                    key={`home:${snapshot.playbook.id}:${snapshot.initiative.id}`}
                    snapshot={snapshot}
                    onOpenPhase={(ph) =>
                      navigate({ kind: "phase-cover", phase: ph }, ph)
                    }
                    onOpenPage={openPage}
                    onOpenView={(viewId) =>
                      navigate({ kind: "sidebar-view", viewId }, activePhase)
                    }
                    onOpenIterations={() => navigate({ kind: "iterations" })}
                    onReload={() => void load()}
                  />
                );
              }
              return (
                <MissingScreen
                  playbook={snapshot.playbook}
                  screen="initiativeHome"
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
                <MissingScreen
                  playbook={snapshot.playbook}
                  screen="phaseCover"
                />
              );
            })()}

          {nav.view.kind === "page" &&
            activePage &&
            activePageTemplate &&
            (() => {
              const activePageState = snapshot.pageStates[activePage.slug];
              const activeDriftNode = snapshot.drift.nodes.find(
                (n) => n.id === `page:${activePage.slug}`,
              );
              return (
                <div className="mx-auto max-w-4xl pb-12">
                  <PageCard
                    key={activePage.slug}
                    page={activePage}
                    {...(activePageState ? { pageState: activePageState } : {})}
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
                    onNavigatePage={openPage}
                    onDelete={() => setDeleting({ pages: [activePage.slug] })}
                    renderBlock={renderBlock}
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
                  onNavigatePage={openPage}
                  onReload={() => void load()}
                  {...archiveProps}
                />
              );
            })()}

          {nav.view.kind === "docs" && docsReport && (
            <DocsView
              report={docsReport}
              {...(nav.view.docPath ? { activeDocPath: nav.view.docPath } : {})}
              onOpenDocs={(docPath, headingId) =>
                navigate({ kind: "docs", docPath }, activePhase, headingId)
              }
              onOpenSearch={(docPrefix) => {
                setSearchDocPrefix(docPrefix);
                setSearchOpen(true);
              }}
            />
          )}

          {nav.view.kind === "agents" && !readOnly && (
            <AgentsView
              view={nav.view}
              snapshot={snapshot}
              onNavigate={(view) => navigate(view)}
            />
          )}

          {nav.view.kind === "iterations" && (
            <IterationsView
              iterations={snapshot.iterations}
              records={snapshot.records}
              playbook={snapshot.playbook}
              snapshot={snapshot}
              {...(nav.view.iterationId
                ? { selectedIterationId: nav.view.iterationId }
                : {})}
              {...(nav.view.iterationPhase
                ? { selectedPhase: nav.view.iterationPhase }
                : {})}
              {...(nav.view.pageSlug
                ? { selectedPageSlug: nav.view.pageSlug }
                : {})}
              onNavigate={(iterationId, pageSlug, iterationPhase) =>
                navigate({
                  kind: "iterations",
                  ...(iterationId ? { iterationId } : {}),
                  ...(iterationPhase ? { iterationPhase } : {}),
                  ...(pageSlug ? { pageSlug } : {}),
                })
              }
              settledCount={settledCount}
              onOpenPage={openPage}
              {...archiveProps}
              {...(canWrite ? { onUnarchive: setUnarchiving } : {})}
            />
          )}
        </main>

        {/* Right Resizable Sidebar: Comments, Inbox, Self-Dev (Core) */}
        <aside
          id="atelier-collaboration"
          hidden={compact && compactPanel !== "collaboration"}
          aria-label="Comments and inbox"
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
                  {canComment && (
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
                            title={`Draw a rectangle to comment on an area of the screen (${shortcut("Shift", "A")})`}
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
                            Select area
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
                        placeholder={`Write feedback or an instruction. To comment on a part, select its text or press ${shortcut("Shift", "A")}.`}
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
                      {!mayDo("send-work") && (
                        <p className="at-text-support mt-2 text-xs">
                          An agent gets it once somebody sends it who may send
                          work.
                        </p>
                      )}
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={!commentBody.trim()}
                          onClick={() => void submitComment(false)}
                          className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                        >
                          {mayDo("send-work") ? "Add to queue" : "Add comment"}
                        </button>
                        {mayDo("send-work") && (
                          <button
                            type="button"
                            disabled={!commentBody.trim()}
                            onClick={() => void submitComment(true)}
                            className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                          >
                            Send now
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {workspaceComments.length > 0 && (
                    <div className="at-border-subtle mt-4 space-y-2 border-t pt-3 first:mt-0 first:border-t-0 first:pt-0">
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
                        {mayDo("send-work") &&
                          queuedWorkspaceComments.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                void sendQueuedComments("workspace").then(() =>
                                  load(),
                                )
                              }
                              className="at-btn-primary inline-flex whitespace-nowrap items-center gap-1 px-2 py-0.5 text-[10px] font-semibold"
                            >
                              <Send className="h-3 w-3" />
                              Send queue ({queuedWorkspaceComments.length})
                            </button>
                          )}
                      </div>
                      <OtherComments
                        snapshot={snapshot}
                        comments={workspaceComments}
                        target="workspace"
                      />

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
                          title="Show the comments on this screen, or all in the initiative"
                          className="at-btn-secondary shrink-0 px-2 py-1 text-[10px] font-semibold uppercase"
                        >
                          {commentScope === "current" ? "This screen" : "All"}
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
                              readOnly={!canComment}
                            >
                              {(c) => (
                                <CommentItem
                                  key={c.id}
                                  comment={c}
                                  active={activeCommentId === c.id}
                                  unanchored={
                                    unanchoredComments.includes(c.id) ||
                                    commentAnchorStatus(
                                      c,
                                      new Map(
                                        snapshot.pages.map((p) => [p.slug, p]),
                                      ),
                                    ) === "lost"
                                  }
                                  onHover={setHoveredCommentId}
                                  onLocate={locateCommentOnPage}
                                  readOnly={!canComment}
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
                          Messages ({unreadInbox} unread)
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
                            {canWrite && (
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
                            )}
                          </div>
                        )}
                      </div>
                      {snapshot.inbox.length > 0 && (
                        <div className="mb-3 flex items-center gap-1.5">
                          <input
                            type="search"
                            value={inboxSearch}
                            onChange={(e) => setInboxSearch(e.target.value)}
                            placeholder="Search messages…"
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
                        <p className="at-text-muted text-xs">
                          No messages yet.
                        </p>
                      ) : filteredInbox.length === 0 ? (
                        <p className="at-text-muted text-xs">
                          No matching messages.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {filteredInbox.slice(0, 40).map((item) => (
                            <InboxItem
                              key={item.id}
                              item={item}
                              snapshot={snapshot}
                              readOnly={!canWrite}
                              onOpenView={openView}
                              onOpenPage={(slug, anchor) =>
                                navigate(
                                  { kind: "page", slug },
                                  snapshot.pages.find((p) => p.slug === slug)
                                    ?.phase,
                                  anchor,
                                )
                              }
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

      {/* Below the rest, so that nothing moves when one of them comes or goes. */}
      <AgentActivityBar
        activeSignals={activeSignals}
        latestDone={latestDoneSignal}
        snapshot={snapshot}
        onOpenView={openView}
        {...(playbookViews?.formatSignalLabel
          ? { formatSignalLabel: playbookViews.formatSignalLabel }
          : {})}
        onCancelled={() => void load()}
      />
      <WaitingWork snapshot={snapshot} onChanged={() => void load()} />

      {/* Core Overlays */}
      <CommentHighlightsLayer
        comments={firstComments}
        activeCommentId={activeCommentId}
        hoveredCommentId={hoveredCommentId}
        selectedTarget={commentTarget}
        viewKey={`${snapshot.initiative.id}:${JSON.stringify(nav.view)}`}
        onClickMark={focusCommentInSidebar}
        onUnanchored={(ids) =>
          setUnanchoredComments((before) =>
            before.join() === ids.join() ? before : ids,
          )
        }
      />

      <TextSelectionCommenter
        disabled={
          !canComment ||
          regionCaptureOpen ||
          uiFrozen ||
          newInitiativeOpen ||
          Boolean(newPagePhase) ||
          Boolean(pendingConfirm) ||
          Boolean(deleting) ||
          Boolean(archiving) ||
          Boolean(unarchiving)
        }
        activePhase={activePhase}
        snapshot={snapshot}
        onSubmitted={(targetMode) => {
          openRightTab(targetMode === "self-dev" ? "self-dev" : "comments");
          void load();
        }}
      />

      {regionCaptureOpen && (
        <RegionCommentOverlay
          onClose={() => setRegionCaptureOpen(false)}
          onSelectRegion={(target) => {
            setRegionCaptureOpen(false);
            setCommentTarget(target);
            openRightTab("comments");
            requestAnimationFrame(() => commentTextareaRef.current?.focus());
          }}
        />
      )}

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

      {archiving && (
        <ArchiveDialog
          candidates={snapshot}
          playbook={snapshot.playbook}
          pages={archiving.pages}
          mayGiveReason={mayDo("decide")}
          onCancel={() => setArchiving(null)}
          onConfirm={async (choice) => {
            await archivePages(choice);
            setArchiving(null);
            await load();
          }}
        />
      )}

      {deleting && (
        <DeletePagesDialog
          pages={deleting.pages}
          phases={deleting.phases?.map((p) => phaseLabelOf(snapshot, p)) ?? []}
          candidates={snapshot}
          mayTakeDecisionBack={mayDo("decide")}
          onArchive={
            canArchive
              ? (pages) => {
                  setDeleting(null);
                  setArchiving({ pages });
                }
              : undefined
          }
          onCancel={() => setDeleting(null)}
          onDone={async ({ pages }) => {
            const { phases = [] } = deleting;
            if (phases.length > 0) await hidePhases(phases);
            setDeleting(null);
            const { view } = nav;
            if (
              view.kind === "page" &&
              pages.some((p) => p.slug === view.slug)
            ) {
              navigate({ kind: "initiative-home" });
            }
            await load();
          }}
        />
      )}

      {unarchiving && (
        <UnarchiveDialog
          wanted={unarchiving}
          iterations={snapshot.iterations}
          Note={playbookViews?.unarchiveNote}
          mayTakeReasonBack={mayDo("decide")}
          onCancel={() => setUnarchiving(null)}
          onDone={() => {
            setUnarchiving(null);
            // The address can name an iteration that is gone.
            navigate({ kind: "iterations" });
            void load();
          }}
        />
      )}

      <ReconcileDialog
        open={Boolean(reconcilePreview)}
        snapshot={snapshot}
        targetLabel={reconcilePreview?.targetLabel ?? ""}
        driftedPages={reconcilePreview?.driftedPages ?? []}
        onCancel={() => setReconcilePreview(null)}
        onConfirm={({ selectedIds, focusNote, agent }) => {
          if (!reconcilePreview) return;
          const scopeText =
            selectedIds.length > 0
              ? `Only these: ${selectedIds.join(", ")}.`
              : "";
          const focusText = focusNote ? ` The user adds: ${focusNote}` : "";
          void emitSignal({
            signalTarget: "workspace",
            tasks: [
              {
                action: "reconcile",
                ...(agent ? { chosenAgent: agent } : {}),
                phase: reconcilePreview.phase,
                target: {
                  kind: "page",
                  id: reconcilePreview.targetId,
                  label: reconcilePreview.targetLabel,
                },
                message:
                  `Reconcile "${reconcilePreview.targetLabel}". Find out with \`atelier drift\` what changed. Update only what does not fit any more, and then run \`atelier reconcile\`. ${scopeText}${focusText}`.trim(),
              },
            ],
          }).then(() => load());
          setReconcilePreview(null);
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
        onConfirm={
          pendingConfirm?.onConfirm &&
          (() => {
            const action = pendingConfirm.onConfirm;
            setPendingConfirm(null);
            void action?.();
          })
        }
      >
        {pendingConfirm?.choosesAgent && (
          <AgentChoice
            snapshot={snapshot}
            value={confirmAgent}
            onChange={setConfirmAgent}
            auto={{ action: "update-page" }}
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
                <h3 className="text-sm font-bold">Check of the initiative</h3>
                <p className="at-text-muted text-xs">
                  {activeValidation.summary.pageCount} pages ·{" "}
                  {activeValidation.summary.recordCount} records · Mermaid
                  diagrams in pages:{" "}
                  {activeValidation.summary.inlineMermaidCount} · {valErrors}{" "}
                  errors · {valWarnings} warnings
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
                  Check again
                </button>
                {mayDo("send-work") && activeValidation.issues.length > 0 && (
                  <WithAgentChoice
                    snapshot={snapshot}
                    auto={{ action: "update-page" }}
                  >
                    {(choice) => (
                      <button
                        type="button"
                        onClick={() => {
                          void emitSignal({
                            signalTarget: "workspace",
                            tasks: [
                              {
                                action: "update-page",
                                ...choice,
                                phase: activePhase,
                                target: {
                                  kind: "page",
                                  id: "workspace-validation",
                                  label: "Check of the initiative",
                                },
                                message: `Fix the ${activeValidation.issues.length} problems that \`atelier validate --strict\` finds, and run it again afterwards.`,
                              },
                            ],
                          }).then(() => load());
                          setValidationOpen(false);
                        }}
                        className="at-btn-primary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
                      >
                        <Sparkles className="h-3 w-3" />
                        Fix with an agent
                      </button>
                    )}
                  </WithAgentChoice>
                )}
                <button
                  type="button"
                  onClick={() => setValidationOpen(false)}
                  className="at-btn-secondary p-1"
                  aria-label="Close"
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
                    No problems in the pages, links, page templates, records,
                    and diagrams.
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
                            [{issue.severity.toUpperCase()} · {issue.foundBy} ·{" "}
                            {issue.code}] {issue.location}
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
                              Open page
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
                    pageType: selectedTemplate?.id ?? "note",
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
                      ? `New page under "${parentPage.title}"`
                      : `New page in ${phaseLabelOf(snapshot, newPagePhase)}`}
                  </h3>
                  <button
                    type="button"
                    onClick={closeNewPageModal}
                    className="at-text-muted p-1 hover:opacity-80"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold">
                    {" "}
                    Template of the Playbook {snapshot.playbook.name}{" "}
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
                      <option value="">Empty page</option>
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
                          ? `Without one: ${selectedTemplate.defaultTitle}`
                          : "For example: Payment providers"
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
                      placeholder="One line"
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
                    Create page
                  </button>
                </div>
              </form>
            </div>
          );
        })()}

      {newInitiativeOpen && (
        <NewInitiativeDialog
          playbooks={snapshot.playbooks}
          playbookId={snapshot.playbook.id}
          onClose={() => setNewInitiativeOpen(false)}
          onCreated={async () => {
            setNewInitiativeOpen(false);
            await showInitiative();
          }}
        />
      )}
    </div>
  );
}

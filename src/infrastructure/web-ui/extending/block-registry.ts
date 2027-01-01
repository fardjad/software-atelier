import { type ReactNode, useSyncExternalStore } from "react";
import type {
  CollectionRecord,
  CollectionRecordsMap,
  Comment,
  CommentTarget,
  Iteration,
  IterationPage,
  Page,
  PageTemplate,
  PhaseId,
  Placeholder,
  Playbook,
  PlaybookPhase,
  ReturningGroup,
  Signal,
} from "../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";

export interface BlockRenderProps {
  readonly blockId: string;
  readonly page: Page;
  readonly template: PageTemplate;
  readonly snapshot: ClientSnapshot;
  readonly comments: readonly Comment[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
  readonly onNavigatePage?: (slug: string) => void;
  readonly onNavigateView?: (viewId: string, anchor?: string) => void;
  readonly onReload: () => void;
}

export type BlockRenderer = (props: BlockRenderProps) => ReactNode;

export interface PlaceholderRenderProps {
  readonly kind: string;
  readonly id: string;
  readonly snapshot?: ClientSnapshot;
  readonly comments: readonly Comment[];
  /** Set in the copy of a page in an iteration, where nothing can be changed. */
  readonly readOnly?: boolean;
  readonly onSelectTarget?: (target: CommentTarget) => void;
  readonly onNavigatePage?: (slug: string) => void;
}

export type PlaceholderRenderer = (props: PlaceholderRenderProps) => ReactNode;

export interface SidebarViewRenderProps {
  readonly viewId: string;
  readonly snapshot: ClientSnapshot;
  readonly records: readonly CollectionRecord[];
  readonly comments: readonly Comment[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
  readonly onNavigatePage: (slug: string) => void;
  readonly onReload: () => void;
  /**
   * Opens the dialog for archiving, with this page and its group selected, or everything settled.
   * Missing if this person can archive nothing now.
   */
  readonly onArchive?: (page?: string) => void;
}

export interface SidebarViewSpec {
  readonly id: string;
  readonly label: string;
  /** Optional phase ID to nest this view under a specific phase in the outline instead of the top-level Playbook Views section. */
  readonly phase?: PhaseId;
  /** Optional per-phase dynamic visibility & badge count (return null to omit from that phase). */
  readonly phaseBadgeCount?: (
    phase: PhaseId,
    snapshot: ClientSnapshot,
  ) => number | null;
  /** Shows the view above the pages of its phase, and not below them. */
  readonly first?: boolean;
  readonly collection?: string;
  readonly order?: number;
  readonly badgeCount?: (snapshot: ClientSnapshot) => number;
  readonly render: (props: SidebarViewRenderProps) => ReactNode;
}

export interface PlaybookPageStatusProps {
  readonly page: Page;
  readonly snapshot: ClientSnapshot;
  readonly onOpenView: ((viewId: string, anchor: string) => void) | undefined;
  readonly onReload: () => void;
}

/** The screens that every Playbook brings. Core has none of its own. */
export interface PlaybookScreens {
  /** The overview of an initiative. */
  readonly initiativeHome: (props: {
    readonly snapshot: ClientSnapshot;
    readonly onOpenPhase: (phase: PhaseId) => void;
    readonly onOpenPage: (slug: string) => void;
    readonly onOpenView: (viewId: string) => void;
    readonly onOpenIterations: () => void;
    readonly onReload: () => void;
  }) => ReactNode;
  /** The cover of a phase. */
  readonly phaseCover: (props: {
    readonly phase: PlaybookPhase;
    readonly snapshot: ClientSnapshot;
    readonly pages: readonly Page[];
    readonly onOpenPage: (slug: string) => void;
    readonly onNewPage: () => void;
    readonly onOpenView: (viewId: string) => void;
    readonly onReload: () => void;
  }) => ReactNode;
}

/** The other parts of the browser that a Playbook can add to. */
export interface PlaybookViewsSpec extends PlaybookScreens {
  /** Something about a whole iteration. It appears above its phases. */
  readonly iterationExtras?: (props: {
    readonly iteration: Iteration;
    readonly records: CollectionRecordsMap;
    /** Opens a page as this iteration has it. */
    readonly onOpenPage: (slug: string) => void;
    /**
     * What a button does that brings a page and its group back. Null if this person may not, or if
     * the page would come from another iteration.
     */
    readonly unarchive: (slug: string) => (() => void) | null;
  }) => ReactNode;
  /** What an iteration saved for one of its pages. It appears below the text of the page. */
  /** Where somebody decided to archive what was not ready: the `basis` that your `onArchive` returned. */
  readonly archiveBasis?: (props: { readonly basis: unknown }) => ReactNode;
  readonly iterationPageExtras?: (props: {
    readonly iteration: Iteration;
    readonly page: IterationPage;
  }) => ReactNode;
  /** What somebody should know before these groups and pages come back from their iterations. */
  readonly unarchiveNote?: (props: {
    readonly groups: readonly ReturningGroup[];
    readonly iterations: readonly Iteration[];
  }) => ReactNode;
  /** The records that an iteration saved. The copies of pages in it show them as they were. */
  readonly iterationRecords?: (iteration: Iteration) => CollectionRecordsMap;
  readonly iterationPhaseExtras?: (props: {
    readonly iteration: Iteration;
    readonly phaseId: PhaseId;
    readonly records: CollectionRecordsMap;
    readonly playbook: Playbook;
    readonly allPages: readonly IterationPage[];
    readonly hoveredKey: string | null;
    readonly hoveredPage: IterationPage | null;
    readonly onHover: (
      key: string | null,
      linkedPageSlugs?: readonly string[],
    ) => void;
  }) => ReactNode;
  /** Optional Playbook-specific right-click context actions for phases and pages in the sidebar outline. */
  readonly contextActions?: (ctx: {
    readonly scope:
      | {
          readonly kind: "phase";
          readonly phase: PhaseId;
          readonly label: string;
        }
      | { readonly kind: "page"; readonly page: Page };
    readonly snapshot: ClientSnapshot;
    readonly onReload: () => void;
    /** Shows a dialog until it calls `close`. */
    readonly openDialog: (render: (close: () => void) => ReactNode) => void;
  }) => readonly PlaybookContextAction[];
  /** The slugs of the pages that wait for the user. The sidebar marks them. */
  readonly pagesWaitingForUser?: (
    snapshot: ClientSnapshot,
  ) => readonly string[];
  /** Whether the actions of its page type make sense for a page. Without it, they always do. */
  readonly offersActions?: (
    page: Page,
    snapshot: Pick<ClientSnapshot, "iterations">,
  ) => boolean;
  /** What the Playbook has to say about a page. It appears above the text of each page. */
  readonly pageStatus?: (props: PlaybookPageStatusProps) => ReactNode;
  /**
   * Short marks on parts of the text of a page, by the id of their element, which
   * `sectionElementId` returns.
   */
  readonly sectionMarks?: (
    page: Page,
    snapshot: ClientSnapshot,
  ) => Readonly<Record<string, string>>;
  /** Optional Playbook-specific activity bar label formatter for custom signal actions. */
  readonly formatSignalLabel?: (signal: Signal) => string | null;
}

export interface PlaybookContextAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly danger?: boolean;
  readonly onSelect: () => void | Promise<void>;
}

interface ClientParts {
  /** By the names that page templates and `[[<id>:block:<name>]]` use. */
  readonly blocks?: Readonly<Record<string, BlockRenderer>>;
  /** Other kinds of placeholders, such as `diagram` for `[[<id>:diagram:<diagram>]]`. */
  readonly placeholders?: Readonly<Record<string, PlaceholderRenderer>>;
  readonly sidebarViews?: readonly SidebarViewSpec[];
}

/** What the `client.tsx` of a Playbook exports. Its id comes from the server. */
export interface PlaybookClient extends ClientParts {
  readonly views: PlaybookViewsSpec;
}

/** What the `client.tsx` of an extension exports that brings no Playbook. */
export interface WorkspaceClientExtension extends ClientParts {
  /** Only if the server does not know it: the Playbook that `views` are for. */
  readonly playbookId?: string;
  /** They are added to those of the Playbook. */
  readonly views?: Partial<PlaybookViewsSpec>;
}

const BLOCK = "block";

interface Parts {
  readonly blocks: Map<string, BlockRenderer>;
  readonly placeholders: Map<string, PlaceholderRenderer>;
  readonly sidebarViews: Map<string, SidebarViewSpec>;
  readonly playbookViews: Map<string, Partial<PlaybookViewsSpec>>;
}

const copyOf = (parts?: Parts): Parts => ({
  blocks: new Map(parts?.blocks),
  placeholders: new Map(parts?.placeholders),
  sidebarViews: new Map(parts?.sidebarViews),
  playbookViews: new Map(parts?.playbookViews),
});

/** What the screens use. */
let shown = copyOf();
/** Where code registers its parts. It is the same, except while extensions load again. */
let open = shown;
/** What came with Atelier, before the first extension. */
let withoutExtensions: Parts | undefined;
const listeners = new Set<() => void>();

/**
 * Runs the code of the extensions, which replaces everything that they registered before. Until it
 * is done, and if it fails, the screens use the parts from before.
 */
export async function replaceExtensions(
  run: () => Promise<unknown>,
): Promise<void> {
  withoutExtensions ??= copyOf(shown);
  open = copyOf(withoutExtensions);
  try {
    await run();
    shown = open;
  } finally {
    open = shown;
  }
  for (const listener of listeners) listener();
}

/** Draws a component again once the extensions are replaced. */
export const useExtensions = (): unknown =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown,
  );

/** Two extensions can use the same name, so the id of each is part of the key. */
const keyOf = (contributorId: string, name: string) =>
  `${contributorId}:${name}`;

export function registerBlocks(
  contributorId: string,
  own: Readonly<Record<string, BlockRenderer>>,
): void {
  for (const [name, render] of Object.entries(own)) {
    open.blocks.set(keyOf(contributorId, name), render);
  }
}

export const resolveBlock = (
  contributorId: string,
  name: string,
): BlockRenderer | undefined => shown.blocks.get(keyOf(contributorId, name));

export function registerPlaceholders(
  contributorId: string,
  own: Readonly<Record<string, PlaceholderRenderer>>,
): void {
  for (const [kind, render] of Object.entries(own)) {
    if (kind === BLOCK) {
      throw new Error(
        `"${contributorId}" cannot register placeholders of the kind "${BLOCK}", because these are for its blocks.`,
      );
    }
    open.placeholders.set(keyOf(contributorId, kind), render);
  }
}

export const resolvePlaceholder = ({
  playbook,
  kind,
}: Pick<Placeholder, "playbook" | "kind">): PlaceholderRenderer | undefined =>
  shown.placeholders.get(keyOf(playbook, kind));

export function registerSidebarViews(views: readonly SidebarViewSpec[]): void {
  for (const v of views) {
    open.sidebarViews.set(v.id, v);
  }
}

export function listSidebarViews(): readonly SidebarViewSpec[] {
  return Array.from(shown.sidebarViews.values()).sort(
    (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id),
  );
}

export function resolveSidebarView(id: string): SidebarViewSpec | undefined {
  return shown.sidebarViews.get(id);
}

export function registerPlaybookViews(
  playbookId: string,
  views: Partial<PlaybookViewsSpec>,
): void {
  const prev = open.playbookViews.get(playbookId) ?? {};
  open.playbookViews.set(playbookId, { ...prev, ...views });
}

/** A screen can be missing, because nobody checks the types of the code of an extension. */
export function resolvePlaybookViews(
  playbookId: string,
): Partial<PlaybookViewsSpec> | undefined {
  return shown.playbookViews.get(playbookId);
}

/** Atelier calls this for every Playbook and extension, with the id that the server uses too. */
export function registerPlaybookClient(
  from: {
    readonly id: string;
    /** The Playbook that it is, or that it adds something to. */
    readonly playbookId?: string;
  },
  extension: PlaybookClient | WorkspaceClientExtension,
): void {
  const { blocks: own, placeholders: kinds, views } = extension;
  if (own) registerBlocks(from.id, own);
  if (kinds) registerPlaceholders(from.id, kinds);
  if (extension.sidebarViews) registerSidebarViews(extension.sidebarViews);
  if (!views) return;
  const playbookId =
    from.playbookId ??
    ("playbookId" in extension ? extension.playbookId : undefined);
  if (!playbookId) {
    throw new Error(
      `The extension "${from.id}" has views but no Playbook. Set \`playbookId\` to the one that they are for.`,
    );
  }
  registerPlaybookViews(playbookId, views);
}

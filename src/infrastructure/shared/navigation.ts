import {
  type Iteration,
  listIterationPages,
  type Page,
  type PhaseId,
} from "../../model/index.ts";

export type PhaseViewTarget =
  | { readonly kind: "initiative-home" }
  | { readonly kind: "phase-cover"; readonly phase: PhaseId }
  | { readonly kind: "page"; readonly slug: string }
  | { readonly kind: "sidebar-view"; readonly viewId: string }
  | { readonly kind: "docs"; readonly docPath?: string }
  | { readonly kind: "impact" }
  | {
      readonly kind: "agents";
      readonly section?: "instances" | "costs" | "connections" | "settings";
      readonly instanceId?: string;
      readonly taskId?: string;
      /** The agent whose cover or settings are open. */
      readonly roleId?: string;
    }
  | {
      readonly kind: "iterations";
      readonly iterationId?: string;
      readonly iterationPhase?: PhaseId;
      readonly pageSlug?: string;
    };

export interface NavigationState {
  readonly phase: PhaseId;
  readonly view: PhaseViewTarget;
  readonly anchor?: string;
}

export interface NavigationSnapshotLike {
  readonly initiative: {
    readonly enabledPhases: readonly PhaseId[];
  };
  readonly pages: readonly Page[];
  readonly iterations: readonly Iteration[];
}

export function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** An address of the browser, and the initiative that it names. */
export interface Address extends NavigationState {
  /** Missing in `/`, and in the addresses of the documentation, which all initiatives share. */
  readonly initiative?: string;
}

const path = (...parts: readonly string[]): string =>
  parts.map((part) => `/${encodeURIComponent(part)}`).join("");

/** The part of an address after its initiative. */
function pathInInitiative(view: PhaseViewTarget): string {
  switch (view.kind) {
    case "initiative-home":
      return "";
    case "phase-cover":
      return path("phases", view.phase);
    case "page":
      return path("pages", view.slug);
    case "sidebar-view":
      return path("views", view.viewId);
    case "docs":
      return path("docs", ...(view.docPath?.split("/") ?? []));
    case "impact":
      return "/impact";
    case "agents": {
      const { instanceId, taskId, section, roleId } = view;
      if (instanceId) return path("agents", "instances", instanceId);
      if (taskId) return path("agents", "tasks", taskId);
      if (section === "settings" && roleId) {
        return path("agents", "settings", roleId);
      }
      if (!section && roleId) return path("agents", "by-id", roleId);
      return section && section !== "instances"
        ? path("agents", section)
        : "/agents";
    }
    case "iterations": {
      const { iterationId, pageSlug, iterationPhase } = view;
      if (!iterationId) return "/iterations";
      if (pageSlug) return path("iterations", iterationId, "pages", pageSlug);
      return iterationPhase
        ? path("iterations", iterationId, "phases", iterationPhase)
        : path("iterations", iterationId);
    }
  }
}

export function formatAddress(
  { view, anchor }: NavigationState,
  initiative: string,
): string {
  const shared = view.kind === "docs" ? "" : path("initiatives", initiative);
  const hash = anchor ? `#${encodeURIComponent(anchor)}` : "";
  return `${shared}${pathInInitiative(view)}${hash}`;
}

function parseInInitiative(
  parts: readonly string[],
): Pick<NavigationState, "phase" | "view"> | null {
  const [head, first, second, third] = parts;
  switch (head) {
    case undefined:
      return { phase: "", view: { kind: "initiative-home" } };
    case "phases":
      return first
        ? { phase: first, view: { kind: "phase-cover", phase: first } }
        : null;
    case "pages":
      return first ? { phase: "", view: { kind: "page", slug: first } } : null;
    case "views":
      return first
        ? { phase: "", view: { kind: "sidebar-view", viewId: first } }
        : null;
    case "impact":
      return { phase: "", view: { kind: "impact" } };
    case "agents": {
      const section =
        first === "costs" || first === "connections" || first === "settings"
          ? first
          : undefined;
      return {
        phase: "",
        view: {
          kind: "agents",
          ...(section ? { section } : {}),
          ...((section === "settings" || first === "by-id") && second
            ? { roleId: second }
            : {}),
          ...(first === "instances" && second ? { instanceId: second } : {}),
          ...(first === "tasks" && second ? { taskId: second } : {}),
        },
      };
    }
    case "iterations":
      return {
        phase: "",
        view: {
          kind: "iterations",
          ...(first ? { iterationId: first } : {}),
          ...(second === "phases" && third ? { iterationPhase: third } : {}),
          ...(second === "pages" && third ? { pageSlug: third } : {}),
        },
      };
    default:
      return null;
  }
}

/** Null if it is not an address of Atelier. */
export function parseAddress(pathname: string, hash = ""): Address | null {
  const parts = pathname.split("/").filter(Boolean).map(safeDecode);
  const anchor = hash.startsWith("#") ? safeDecode(hash.slice(1)) : "";
  const withAnchor = anchor ? { anchor } : {};
  const [head, ...rest] = parts;
  if (head === undefined) {
    return { phase: "", view: { kind: "initiative-home" }, ...withAnchor };
  }
  if (head === "docs") {
    const docPath = rest.join("/");
    return {
      phase: "",
      view: { kind: "docs", ...(docPath ? { docPath } : {}) },
      ...withAnchor,
    };
  }
  const [initiative, ...inInitiative] = rest;
  if (head !== "initiatives" || !initiative) return null;
  const found = parseInInitiative(inInitiative);
  return found && { ...found, initiative, ...withAnchor };
}

/** Where a page is: in its phase, or else in the newest iteration that has it. */
export function findPage(
  slug: string,
  { pages, iterations }: NavigationSnapshotLike,
): NavigationState | null {
  const page = pages.find((p) => p.slug === slug);
  if (page) return { phase: page.phase, view: { kind: "page", slug } };
  const [newest] = iterations
    .filter((it) => listIterationPages(it).some((p) => p.slug === slug))
    .sort((a, b) => b.number - a.number);
  return newest
    ? {
        phase: "",
        view: { kind: "iterations", iterationId: newest.id, pageSlug: slug },
      }
    : null;
}

export function resolveNavigationState(
  requested: NavigationState | null,
  snapshot: NavigationSnapshotLike,
): NavigationState {
  const defaultPhase = snapshot.initiative.enabledPhases[0] ?? "default";
  if (!requested) {
    return {
      phase: defaultPhase,
      view: { kind: "initiative-home" },
    };
  }
  if (requested.view.kind === "page") {
    const found = findPage(requested.view.slug, snapshot);
    if (found) {
      return {
        phase: found.phase || defaultPhase,
        view: found.view,
        ...(requested.anchor ? { anchor: requested.anchor } : {}),
      };
    }
    return { phase: defaultPhase, view: { kind: "initiative-home" } };
  }
  if (requested.view.kind === "phase-cover") {
    const ph = requested.view.phase;
    if (snapshot.initiative.enabledPhases.includes(ph)) {
      return requested;
    }
    return { phase: defaultPhase, view: { kind: "initiative-home" } };
  }
  return {
    phase: requested.phase || defaultPhase,
    view: requested.view,
    ...(requested.anchor ? { anchor: requested.anchor } : {}),
  };
}

import {
  ALL_PHASES,
  type PageDocument,
  type PhaseId,
} from "../../../model/index.ts";
import type {
  PhaseArtifactSection,
  PhaseViewTarget,
} from "./components/PhaseOutline.tsx";

export interface NavigationState {
  readonly phase: PhaseId;
  readonly view: PhaseViewTarget;
}

export interface PageLineageHint {
  readonly phase: PhaseId;
  readonly parentSlug?: string;
}

export interface NavigationSnapshotLike {
  readonly pages: readonly PageDocument[];
  readonly enabledPhases: readonly PhaseId[];
}

export interface ResolvedNavigation extends NavigationState {
  readonly recovered: boolean;
  readonly recoveryReason?: string;
}

const VALID_PHASES = new Set<string>(ALL_PHASES);

const VALID_SECTIONS_BY_PHASE: Readonly<
  Record<PhaseId, ReadonlySet<PhaseArtifactSection>>
> = {
  discover: new Set<PhaseArtifactSection>(["sources", "questions"]),
  discuss: new Set<PhaseArtifactSection>(["decisions", "questions"]),
  model: new Set<PhaseArtifactSection>(["diagrams", "glossary", "questions"]),
  plan: new Set<PhaseArtifactSection>(["plan", "questions"]),
};

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Formats an Atelier navigation state into a clean, shareable History API URL.
 */
export function formatNavigationUrl(state: NavigationState): string {
  const { phase, view } = state;
  switch (view.kind) {
    case "initiative-overview":
      return "/";
    case "docs": {
      const base = view.docPath
        ? `/docs/${view.docPath
            .split("/")
            .map((s) => encodeURIComponent(s))
            .join("/")}`
        : "/docs";
      return view.headingId
        ? `${base}#${encodeURIComponent(view.headingId)}`
        : base;
    }
    case "impact-report":
      return "/impact-report";
    case "iterations": {
      if (view.iterationId && view.pageSlug) {
        return `/iterations/${encodeURIComponent(view.iterationId)}/${encodeURIComponent(view.pageSlug)}`;
      }
      if (view.iterationId && view.archivePhase) {
        return `/iterations/${encodeURIComponent(view.iterationId)}/phase/${encodeURIComponent(view.archivePhase)}`;
      }
      if (view.iterationId) {
        return `/iterations/${encodeURIComponent(view.iterationId)}`;
      }
      return "/iterations";
    }
    case "overview":
      return `/phases/${encodeURIComponent(phase)}`;
    case "page": {
      const base = `/pages/${encodeURIComponent(view.slug)}`;
      return view.headingId
        ? `${base}#${encodeURIComponent(view.headingId)}`
        : base;
    }
    case "artifact": {
      const base = `/phases/${encodeURIComponent(phase)}/${encodeURIComponent(view.section)}`;
      return view.anchorId
        ? `${base}#${encodeURIComponent(view.anchorId)}`
        : base;
    }
  }
}

/**
 * Parses `window.location.pathname` and `window.location.hash` into a requested NavigationState.
 * Returns `null` when the URL path is unrecognized so callers can recover cleanly.
 */
export function parseNavigationUrl(
  pathname: string,
  hash = "",
): NavigationState | null {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  const anchor = hash.replace(/^#/, "").trim();
  const decodedAnchor = anchor ? safeDecode(anchor) : undefined;

  if (normalized === "/") {
    return { phase: "discover", view: { kind: "initiative-overview" } };
  }

  if (normalized === "/impact-report") {
    return { phase: "discover", view: { kind: "impact-report" } };
  }

  if (normalized === "/iterations") {
    return { phase: "discover", view: { kind: "iterations" } };
  }

  if (normalized.startsWith("/iterations/")) {
    const parts = normalized.slice("/iterations/".length).split("/").filter(Boolean).map(safeDecode);
    const maybePhase = parts[2];
    if (
      parts[1] === "phase" &&
      (maybePhase === "discover" ||
        maybePhase === "discuss" ||
        maybePhase === "model" ||
        maybePhase === "plan")
    ) {
      return {
        phase: "discover",
        view: {
          kind: "iterations",
          ...(parts[0] ? { iterationId: parts[0] } : {}),
          archivePhase: maybePhase,
        },
      };
    }
    return {
      phase: "discover",
      view: {
        kind: "iterations",
        ...(parts[0] ? { iterationId: parts[0] } : {}),
        ...(parts[1] ? { pageSlug: parts[1] } : {}),
      },
    };
  }

  const segments = normalized.split("/").filter(Boolean).map(safeDecode);

  if (segments[0] === "docs") {
    const docPath = segments.slice(1).join("/");
    return {
      phase: "discover",
      view: {
        kind: "docs",
        ...(docPath ? { docPath } : {}),
        ...(decodedAnchor ? { headingId: decodedAnchor } : {}),
      },
    };
  }

  if (segments[0] === "pages" && segments.length === 2 && segments[1]) {
    return {
      phase: "discover",
      view: {
        kind: "page",
        slug: segments[1],
        ...(decodedAnchor ? { headingId: decodedAnchor } : {}),
      },
    };
  }

  if (
    segments[0] === "phases" &&
    segments[1] &&
    VALID_PHASES.has(segments[1])
  ) {
    const phase = segments[1] as PhaseId;
    if (segments.length === 2) {
      return { phase, view: { kind: "overview" } };
    }
    if (segments.length === 3 && segments[2]) {
      const section = segments[2] as PhaseArtifactSection;
      const allowed = VALID_SECTIONS_BY_PHASE[phase];
      if (allowed.has(section)) {
        return {
          phase,
          view: {
            kind: "artifact",
            section,
            ...(decodedAnchor ? { anchorId: decodedAnchor } : {}),
          },
        };
      }
      // Valid phase, invalid section — return phase cover so recovery can still keep phase context
      return null;
    }
  }

  return null;
}

/**
 * Resolves a requested navigation state against the live workspace snapshot.
 * If a page was deleted, moved to a disabled phase, or a URL is stale/invalid,
 * recovers deterministically: surviving parent page -> phase cover -> initiative overview.
 */
export function resolveNavigationState(
  requested: NavigationState | null,
  snapshot: NavigationSnapshotLike,
  lineageHints?: ReadonlyMap<string, PageLineageHint>,
): ResolvedNavigation {
  const enabledSet = new Set<PhaseId>(snapshot.enabledPhases);
  const fallbackPhase: PhaseId = snapshot.enabledPhases[0] ?? "discover";

  if (!requested) {
    return {
      phase: fallbackPhase,
      view: { kind: "initiative-overview" },
      recovered: true,
      recoveryReason: "Unrecognized URL — returned to initiative overview.",
    };
  }

  if (requested.view.kind === "initiative-overview") {
    return {
      phase: enabledSet.has(requested.phase) ? requested.phase : fallbackPhase,
      view: { kind: "initiative-overview" },
      recovered: false,
    };
  }

  if (requested.view.kind === "docs") {
    return {
      phase: fallbackPhase,
      view: requested.view,
      recovered: false,
    };
  }

  if (requested.view.kind === "impact-report") {
    return {
      phase: fallbackPhase,
      view: { kind: "impact-report" },
      recovered: false,
    };
  }

  if (requested.view.kind === "iterations") {
    return {
      phase: fallbackPhase,
      view: requested.view,
      recovered: false,
    };
  }

  if (requested.view.kind === "overview") {
    if (enabledSet.has(requested.phase)) {
      return {
        phase: requested.phase,
        view: { kind: "overview" },
        recovered: false,
      };
    }
    return {
      phase: fallbackPhase,
      view: { kind: "initiative-overview" },
      recovered: true,
      recoveryReason: `Phase "${requested.phase}" is currently hidden — returned to initiative overview.`,
    };
  }

  if (requested.view.kind === "artifact") {
    if (!enabledSet.has(requested.phase)) {
      return {
        phase: fallbackPhase,
        view: { kind: "initiative-overview" },
        recovered: true,
        recoveryReason: `Phase "${requested.phase}" is currently hidden — returned to initiative overview.`,
      };
    }
    const allowed = VALID_SECTIONS_BY_PHASE[requested.phase];
    if (!allowed.has(requested.view.section)) {
      return {
        phase: requested.phase,
        view: { kind: "overview" },
        recovered: true,
        recoveryReason: `Section "${requested.view.section}" is not available in "${requested.phase}" — returned to phase overview.`,
      };
    }
    return {
      phase: requested.phase,
      view: requested.view,
      recovered: false,
    };
  }

  // Page view: look up by slug across all phases so phase moves keep links valid
  const slug = requested.view.slug;
  const pageBySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
  const found = pageBySlug.get(slug);

  if (found && enabledSet.has(found.phase)) {
    return {
      phase: found.phase,
      view: {
        kind: "page",
        slug: found.slug,
        ...(requested.view.headingId
          ? { headingId: requested.view.headingId }
          : {}),
      },
      recovered: false,
    };
  }

  // Page deleted or its phase was disabled — walk lineage hints to find the nearest surviving parent page
  const visited = new Set<string>([slug]);
  let candidateParentSlug =
    found?.parentSlug ?? lineageHints?.get(slug)?.parentSlug;
  while (candidateParentSlug && !visited.has(candidateParentSlug)) {
    visited.add(candidateParentSlug);
    const parentPage = pageBySlug.get(candidateParentSlug);
    if (parentPage && enabledSet.has(parentPage.phase)) {
      return {
        phase: parentPage.phase,
        view: { kind: "page", slug: parentPage.slug },
        recovered: true,
        recoveryReason: `Page "${slug}" is no longer available — opened parent page "${parentPage.title}".`,
      };
    }
    candidateParentSlug =
      parentPage?.parentSlug ??
      lineageHints?.get(candidateParentSlug)?.parentSlug;
  }

  // Next fallback: phase cover page if the deleted page's phase is still enabled
  const hintPhase = found?.phase ?? lineageHints?.get(slug)?.phase;
  if (hintPhase && enabledSet.has(hintPhase)) {
    return {
      phase: hintPhase,
      view: { kind: "overview" },
      recovered: true,
      recoveryReason: `Page "${slug}" is no longer available — returned to phase overview.`,
    };
  }

  // Final fallback: initiative overview
  return {
    phase: fallbackPhase,
    view: { kind: "initiative-overview" },
    recovered: true,
    recoveryReason: `Page "${slug}" is no longer available — returned to initiative overview.`,
  };
}

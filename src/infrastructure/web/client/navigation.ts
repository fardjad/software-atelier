import type { PageDocument, PhaseId } from "../../../model/index.ts";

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
      readonly agentId?: string;
    }
  | {
      readonly kind: "archive";
      readonly iterationId?: string;
      readonly archivePhase?: PhaseId;
      readonly pageSlug?: string;
    };

export interface NavigationState {
  readonly phase: PhaseId;
  readonly view: PhaseViewTarget;
  readonly anchor?: string;
}

export interface NavigationSnapshotLike {
  readonly config: {
    readonly enabledPhases: readonly PhaseId[];
  };
  readonly pages: readonly PageDocument[];
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function formatNavigationUrl(state: NavigationState): string {
  const hash = state.anchor ? `#${encodeURIComponent(state.anchor)}` : "";
  const v = state.view;
  switch (v.kind) {
    case "initiative-home":
      return `/${hash}`;
    case "phase-cover":
      return `/phases/${encodeURIComponent(v.phase)}${hash}`;
    case "page":
      return `/pages/${encodeURIComponent(v.slug)}${hash}`;
    case "sidebar-view":
      return `/views/${encodeURIComponent(v.viewId)}${hash}`;
    case "docs":
      return v.docPath
        ? `/docs/${v.docPath.split("/").map(encodeURIComponent).join("/")}${hash}`
        : `/docs${hash}`;
    case "impact":
      return `/impact${hash}`;
    case "agents":
      if (v.instanceId) {
        return `/agents/instances/${encodeURIComponent(v.instanceId)}${hash}`;
      }
      if (v.taskId) {
        return `/agents/tasks/${encodeURIComponent(v.taskId)}${hash}`;
      }
      if (v.section === "settings" && v.agentId) {
        return `/agents/settings/${encodeURIComponent(v.agentId)}${hash}`;
      }
      if (!v.section && v.agentId) {
        return `/agents/by-id/${encodeURIComponent(v.agentId)}${hash}`;
      }
      return v.section && v.section !== "instances"
        ? `/agents/${v.section}${hash}`
        : `/agents${hash}`;
    case "archive":
      if (v.iterationId && v.pageSlug) {
        return `/archive/${encodeURIComponent(v.iterationId)}/pages/${encodeURIComponent(v.pageSlug)}${hash}`;
      }
      if (v.iterationId && v.archivePhase) {
        return `/archive/${encodeURIComponent(v.iterationId)}/phases/${encodeURIComponent(v.archivePhase)}${hash}`;
      }
      if (v.iterationId) {
        return `/archive/${encodeURIComponent(v.iterationId)}${hash}`;
      }
      return `/archive${hash}`;
  }
}

export function parseNavigationUrl(
  pathname: string,
  hash = "",
): NavigationState | null {
  const anchor = hash.startsWith("#") ? safeDecode(hash.slice(1)) : "";
  const parts = pathname.split("/").filter(Boolean).map(safeDecode);

  if (parts.length === 0) {
    return {
      phase: "",
      view: { kind: "initiative-home" },
      ...(anchor ? { anchor } : {}),
    };
  }

  const head = parts[0];
  if (head === "phases" && parts[1]) {
    return {
      phase: parts[1],
      view: { kind: "phase-cover", phase: parts[1] },
      ...(anchor ? { anchor } : {}),
    };
  }
  if (head === "pages" && parts[1]) {
    return {
      phase: "",
      view: { kind: "page", slug: parts[1] },
      ...(anchor ? { anchor } : {}),
    };
  }
  if (head === "views" && parts[1]) {
    return {
      phase: "",
      view: { kind: "sidebar-view", viewId: parts[1] },
      ...(anchor ? { anchor } : {}),
    };
  }
  if (head === "docs") {
    const docPath = parts.length > 1 ? parts.slice(1).join("/") : undefined;
    return {
      phase: "",
      view: docPath ? { kind: "docs", docPath } : { kind: "docs" },
      ...(anchor ? { anchor } : {}),
    };
  }
  if (head === "impact") {
    return {
      phase: "",
      view: { kind: "impact" },
      ...(anchor ? { anchor } : {}),
    };
  }
  if (head === "agents") {
    const instanceId = parts[1] === "instances" ? parts[2] : undefined;
    const taskId = parts[1] === "tasks" ? parts[2] : undefined;
    const section =
      parts[1] === "costs" ||
      parts[1] === "connections" ||
      parts[1] === "settings"
        ? parts[1]
        : undefined;
    return {
      phase: "",
      view: {
        kind: "agents",
        ...(section ? { section } : {}),
        ...((section === "settings" || parts[1] === "by-id") && parts[2]
          ? { agentId: parts[2] }
          : {}),
        ...(instanceId ? { instanceId } : {}),
        ...(taskId ? { taskId } : {}),
      },
      ...(anchor ? { anchor } : {}),
    };
  }
  if (head === "archive") {
    const iterationId = parts[1];
    const pageSlug = parts[2] === "pages" ? parts[3] : undefined;
    const archivePhase = parts[2] === "phases" ? parts[3] : undefined;
    return {
      phase: "",
      view: {
        kind: "archive",
        ...(iterationId ? { iterationId } : {}),
        ...(archivePhase ? { archivePhase } : {}),
        ...(pageSlug ? { pageSlug } : {}),
      },
      ...(anchor ? { anchor } : {}),
    };
  }
  return null;
}

export function resolveNavigationState(
  requested: NavigationState | null,
  snapshot: NavigationSnapshotLike,
): NavigationState {
  const defaultPhase = snapshot.config.enabledPhases[0] ?? "default";
  if (!requested) {
    return {
      phase: defaultPhase,
      view: { kind: "initiative-home" },
    };
  }
  if (requested.view.kind === "page") {
    const slug = requested.view.slug;
    const found = snapshot.pages.find((p) => p.slug === slug);
    if (found) {
      return {
        phase: found.phase,
        view: { kind: "page", slug: found.slug },
        ...(requested.anchor ? { anchor: requested.anchor } : {}),
      };
    }
    return { phase: defaultPhase, view: { kind: "initiative-home" } };
  }
  if (requested.view.kind === "phase-cover") {
    const ph = requested.view.phase;
    if (snapshot.config.enabledPhases.includes(ph)) {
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

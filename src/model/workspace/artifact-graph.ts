import type { AlignmentPolicy, PlaybookPhaseFlowEdge } from "./alignment.ts";
import {
  type CollectionRecordsMap,
  type CollectionSpec,
  recordArtifactId,
} from "./collections.ts";
import type { Iteration, Page, PhaseId } from "./initiative.ts";
import { placeholdersIn, placeholderText } from "./placeholders.ts";
import type { WorkspacePlaybook } from "./playbook.ts";
import type { PageTemplate } from "./templates.ts";

export type ArtifactKind = "page" | "record";

export type ArtifactId = string;

export type DependencyEdgeKind = "explicit" | "reference" | "phase-flow";

export interface ArtifactEdge {
  readonly from: ArtifactId;
  readonly to: ArtifactId;
  readonly kind: DependencyEdgeKind;
  readonly reason: string;
  /**
   * Set if the upstream is a part of the downstream, such as a record that a page shows as its
   * own. Adding one does not make the page drifted, but changing one does.
   */
  readonly isPart?: true;
}

export interface DependencyEvaluationInput {
  readonly pages: readonly Page[];
  readonly records?: CollectionRecordsMap;
  readonly iterations?: readonly Iteration[];
  readonly collections?: readonly CollectionSpec[];
  readonly templates?: readonly PageTemplate[];
  readonly playbook?: WorkspacePlaybook;
  readonly alignmentPolicy?: AlignmentPolicy;
}

export function pageArtifactId(slug: string): ArtifactId {
  return `page:${slug}`;
}

/**
 * Pure, runtime-agnostic deterministic 64-bit FNV-1a hex fingerprint.
 */
export function fingerprintText(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0")
  );
}

interface RawArtifactNode {
  readonly id: ArtifactId;
  readonly kind: ArtifactKind;
  readonly collection?: string;
  readonly phase: PhaseId;
  readonly label: string;
  readonly contentHash: string;
  readonly noReconcile?: string;
}

/** Changes only if what the page says does, and not with its place or its links. */
export const pageFingerprint = ({
  title,
  summary,
  body,
}: Pick<Page, "title" | "summary" | "body">): string =>
  fingerprintText(JSON.stringify({ title, summary, body }));

function collectArtifacts(
  input: DependencyEvaluationInput,
): readonly RawArtifactNode[] {
  const nodes: RawArtifactNode[] = [];
  const defaultPhase = input.playbook?.phases[0]?.id ?? "default";

  for (const p of input.pages) {
    nodes.push({
      id: pageArtifactId(p.slug),
      kind: "page",
      phase: p.phase,
      label: p.title || p.slug,
      contentHash: pageFingerprint(p),
    });
  }

  const specById = new Map(
    (input.collections ?? []).map((spec) => [spec.id, spec]),
  );

  for (const [colId, list] of Object.entries(input.records ?? {})) {
    const spec = specById.get(colId);
    for (const rec of list) {
      const summary = spec?.summarize(rec.data, rec.id);
      const phase = summary?.phase ?? spec?.phase ?? defaultPhase;
      const label = summary?.title
        ? `${rec.id}: ${summary.title}`
        : `${colId}:${rec.id}`;
      // When a record was saved says nothing about its content.
      const { updatedAt: _, ...content } =
        spec?.contentOf?.(rec.data) ?? rec.data;
      nodes.push({
        id: recordArtifactId(colId, rec.id),
        kind: "record",
        collection: colId,
        phase,
        label,
        contentHash: fingerprintText(JSON.stringify(content)),
        ...(spec?.noReconcile ? { noReconcile: spec.noReconcile } : {}),
      });
    }
  }

  return nodes;
}

function buildPhaseOrderMap(
  input: DependencyEvaluationInput,
): ReadonlyMap<PhaseId, number> {
  const map = new Map<PhaseId, number>();
  if (input.playbook?.phases) {
    const sorted = [...input.playbook.phases].sort((a, b) => a.order - b.order);
    for (let idx = 0; idx < sorted.length; idx++) {
      const p = sorted[idx];
      if (p) map.set(p.id, idx);
    }
  }
  return map;
}

function extractMarkdownReferences(
  body: string,
  knownIds: ReadonlySet<ArtifactId>,
  recordIdLookup: ReadonlyMap<string, ArtifactId>,
): readonly { readonly id: ArtifactId; readonly reason: string }[] {
  const refs = new Map<ArtifactId, string>();

  // page:<slug> links
  for (const m of body.matchAll(/(?:page:|#page:)([a-zA-Z0-9._-]+)/g)) {
    const slug = m[1];
    if (!slug) continue;
    const id = pageArtifactId(slug);
    if (knownIds.has(id)) {
      refs.set(id, `References page:${slug}`);
    }
  }

  // Placeholders, such as [[example:card:login]]. A block is not a record.
  for (const placeholder of placeholdersIn(body)) {
    const { kind, id } = placeholder;
    if (kind === "block") continue;
    const matched = [
      recordArtifactId(kind, id),
      recordArtifactId(`${kind}s`, id),
    ].find((each) => knownIds.has(each));
    const found = matched ?? recordIdLookup.get(id);
    if (found) refs.set(found, `Embeds ${placeholderText(placeholder)}`);
  }

  // Exact record ID token mentions (e.g. `DEC-001` or `dec-foo`)
  for (const [recId, artId] of recordIdLookup.entries()) {
    if (recId.length < 4 || recId === "default") continue;
    if (refs.has(artId)) continue;
    if (body.includes(recId)) {
      refs.set(artId, `Mentions record ${recId}`);
    }
  }

  return Array.from(refs.entries()).map(([id, reason]) => ({ id, reason }));
}

/** Without rules of the Playbook, each phase builds on the one before it. */
function flowsBetweenPhases({
  playbook,
}: DependencyEvaluationInput): readonly PlaybookPhaseFlowEdge[] {
  const phases = [...(playbook?.phases ?? [])].sort(
    (a, b) => a.order - b.order,
  );
  return phases.slice(1).flatMap((to, i) => {
    const from = phases[i];
    return from
      ? [
          {
            from: from.id,
            to: to.id,
            reason: `${from.shortLabel} feeds ${to.shortLabel}`,
          },
        ]
      : [];
  });
}

export const templatesOf = ({
  templates,
  playbook,
}: DependencyEvaluationInput) => templates ?? playbook?.templates ?? [];

export function buildArtifactDependencyGraph(
  input: DependencyEvaluationInput,
): {
  readonly rawNodes: readonly RawArtifactNode[];
  readonly edges: readonly ArtifactEdge[];
} {
  const rawNodes = collectArtifacts(input);
  const knownIds = new Set(rawNodes.map((n) => n.id));
  const phaseOrder = buildPhaseOrderMap(input);
  const phaseRank = (phase: PhaseId): number => phaseOrder.get(phase) ?? 99;

  // Lookup bare record IDs -> record:<collection>:<id> when unambiguous
  const recordIdLookup = new Map<string, ArtifactId>();
  const duplicateRecordIds = new Set<string>();
  for (const [colId, list] of Object.entries(input.records ?? {})) {
    for (const rec of list) {
      const artId = recordArtifactId(colId, rec.id);
      if (recordIdLookup.has(rec.id)) {
        duplicateRecordIds.add(rec.id);
      } else {
        recordIdLookup.set(rec.id, artId);
      }
    }
  }
  for (const dup of duplicateRecordIds) {
    recordIdLookup.delete(dup);
  }

  const edgeMap = new Map<string, ArtifactEdge>();
  const addEdge = (
    from: ArtifactId,
    to: ArtifactId,
    kind: DependencyEdgeKind,
    reason: string,
    isPart?: true,
  ) => {
    if (from === to) return;
    if (!knownIds.has(from) || !knownIds.has(to)) return;
    const key = `${from}->${to}`;
    const existing = edgeMap.get(key);
    const rank = (k: DependencyEdgeKind) =>
      k === "explicit" ? 3 : k === "reference" ? 2 : 1;
    if (!existing || rank(kind) > rank(existing.kind)) {
      edgeMap.set(key, {
        ...{ from, to, kind, reason },
        ...(isPart ? { isPart } : {}),
      });
    }
  };

  const resolveRef = (
    raw: string,
    preferredCollection?: string,
  ): ArtifactId | null => {
    if (knownIds.has(raw)) return raw;
    if (knownIds.has(pageArtifactId(raw))) return pageArtifactId(raw);
    if (preferredCollection) {
      const sameCol = recordArtifactId(preferredCollection, raw);
      if (knownIds.has(sameCol)) return sameCol;
    }
    // Support "<collection>:<id>" shorthand
    const colonIdx = raw.indexOf(":");
    if (colonIdx > 0) {
      const col = raw.slice(0, colonIdx);
      const id = raw.slice(colonIdx + 1);
      const candidate = recordArtifactId(col, id);
      if (knownIds.has(candidate)) return candidate;
      const pluralCandidate = recordArtifactId(`${col}s`, id);
      if (knownIds.has(pluralCandidate)) return pluralCandidate;
    }
    return recordIdLookup.get(raw) ?? null;
  };

  const policy = input.alignmentPolicy ?? input.playbook?.alignment;
  const phaseFlows = policy?.phaseFlow ?? flowsBetweenPhases(input);

  // 1. Explicit page parentSlug + dependsOn + inline Markdown references
  const pageBySlug = new Map(input.pages.map((p) => [p.slug, p]));
  /** The pages that say themselves what they build on in the phase before them. */
  const namesItsPages = new Set(
    input.pages.filter((p) => {
      const before = new Set([
        ...phaseFlows.filter((f) => f.to === p.phase).map((f) => f.from),
        ...[...phaseOrder.keys()].filter(
          (phase) => phaseRank(phase) === phaseRank(p.phase) - 1,
        ),
      ]);
      return (p.dependsOn ?? []).some((dep) => {
        const id = resolveRef(dep);
        return input.pages.some(
          (other) =>
            pageArtifactId(other.slug) === id && before.has(other.phase),
        );
      });
    }),
  );
  for (const p of input.pages) {
    const targetId = pageArtifactId(p.slug);
    if (p.parentSlug) {
      const parentId = pageArtifactId(p.parentSlug);
      if (knownIds.has(parentId)) {
        addEdge(parentId, targetId, "explicit", `Child of ${p.parentSlug}`);
      }
    }
    for (const dep of p.dependsOn ?? []) {
      const fromId = resolveRef(dep);
      if (fromId) {
        addEdge(fromId, targetId, "explicit", `Explicit dependsOn ${dep}`);
      }
    }
    const refs = extractMarkdownReferences(p.body, knownIds, recordIdLookup);
    for (const ref of refs) {
      const refNode = rawNodes.find((n) => n.id === ref.id);
      if (!refNode) continue;
      // A page that only mentions another one does not build on it, if it says what it builds on.
      if (refNode.kind === "page" && namesItsPages.has(p)) continue;
      if (phaseRank(refNode.phase) <= phaseRank(p.phase)) {
        addEdge(ref.id, targetId, "reference", ref.reason);
      }
    }
  }

  // 2. Explicit collection record dependsOn
  const specById = new Map(
    (input.collections ?? []).map((spec) => [spec.id, spec]),
  );
  for (const [colId, list] of Object.entries(input.records ?? {})) {
    const spec = specById.get(colId);
    for (const rec of list) {
      const targetId = recordArtifactId(colId, rec.id);
      const summary = spec?.summarize(rec.data, rec.id);
      const deps =
        summary?.dependsOn ??
        (Array.isArray(rec.data.dependsOn)
          ? (rec.data.dependsOn as readonly unknown[]).filter(
              (d): d is string => typeof d === "string",
            )
          : []);
      for (const dep of deps) {
        const fromId = resolveRef(dep, colId);
        if (fromId) {
          addEdge(
            fromId,
            targetId,
            "explicit",
            `${colId}:${rec.id} depends on ${dep}`,
          );
        }
      }
    }
  }

  // 3. Playbook-declared AlignmentPolicy (declarative phaseFlow + templateDependencies + optional TS hook)
  const templatesById = new Map(templatesOf(input).map((t) => [t.id, t]));
  const participatesInPhaseFlow = (p: Page): boolean => {
    const tpl = templatesById.get(p.pageType);
    return (tpl?.phaseFlow ?? "auto") !== "explicit-only";
  };

  const rootsByPhase = new Map<PhaseId, Page[]>();
  for (const p of input.pages) {
    if (p.parentSlug && pageBySlug.has(p.parentSlug)) continue;
    const list = rootsByPhase.get(p.phase) ?? [];
    list.push(p);
    rootsByPhase.set(p.phase, list);
  }

  // 3a. Declarative phaseFlow (explicit list, or default adjacent Playbook phases in order)
  for (const flow of phaseFlows) {
    const fromRoots = rootsByPhase.get(flow.from) ?? [];
    const toRoots = rootsByPhase.get(flow.to) ?? [];
    for (const src of fromRoots) {
      if (!participatesInPhaseFlow(src)) continue;
      for (const dst of toRoots) {
        if (!participatesInPhaseFlow(dst) || namesItsPages.has(dst)) continue;
        addEdge(
          pageArtifactId(src.slug),
          pageArtifactId(dst.slug),
          "phase-flow",
          flow.reason ?? `${flow.from} feeds ${flow.to}`,
        );
      }
    }
  }

  // 3b. Declarative templateDependencies (from AlignmentPolicy or Playbook manifest)
  const templateDeps = [
    ...(input.playbook?.templateDependencies ?? []),
    ...(policy?.templateDependencies ?? []),
  ];
  for (const td of templateDeps) {
    const upstreamPages = input.pages.filter(
      (p) => p.pageType === td.dependsOnPageType,
    );
    const downstreamPages = input.pages.filter(
      (p) => p.pageType === td.fromPageType && !namesItsPages.has(p),
    );
    for (const up of upstreamPages) {
      for (const down of downstreamPages) {
        addEdge(
          pageArtifactId(up.slug),
          pageArtifactId(down.slug),
          "phase-flow",
          td.reason,
        );
      }
    }
  }

  // 3c. Optional Playbook TypeScript hook for extra edges
  if (policy?.computeExtraEdges) {
    const extraEdges = policy.computeExtraEdges({
      pages: input.pages,
      records: input.records ?? {},
      iterations: input.iterations ?? [],
      templates: templatesOf(input),
      ...(input.playbook ? { playbook: input.playbook } : {}),
    });
    for (const edge of extraEdges) {
      addEdge(edge.from, edge.to, edge.kind, edge.reason, edge.isPart);
    }
  }

  return { rawNodes, edges: Array.from(edgeMap.values()) };
}

/** True if someone linked the two, and false if only the order of the phases connects them. */
export function isRecordedLink(edge: Pick<ArtifactEdge, "kind">): boolean {
  return edge.kind !== "phase-flow";
}

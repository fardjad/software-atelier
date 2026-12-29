import type {
  CollectionRecord,
  CollectionRecordsMap,
  CollectionSpec,
} from "./collections.ts";
import { recordArtifactId } from "./collections.ts";
import type { Iteration, Page, PageState, PhaseId } from "./initiative.ts";
import { placeholdersIn, placeholderText } from "./placeholders.ts";
import type {
  AlignmentPolicy,
  Playbook,
  PlaybookPhaseFlowEdge,
} from "./playbook.ts";
import { isUnwritten, type PageTemplate } from "./templates.ts";

export type ArtifactKind = "page" | "record";

export type ArtifactId = string;

export type DependencyEdgeKind = "explicit" | "reference" | "phase-flow";

export interface ArtifactEdge {
  readonly from: ArtifactId;
  readonly to: ArtifactId;
  readonly kind: DependencyEdgeKind;
  readonly reason: string;
}

export interface ArtifactBaselineEntry {
  readonly contentHash: string;
  readonly reconciledInputs: Readonly<Record<ArtifactId, string>>;
  readonly updatedAt: string;
}

export interface DependencyBaseline {
  readonly version: 1;
  readonly artifacts: Readonly<Record<ArtifactId, ArtifactBaselineEntry>>;
}

export interface DriftReason {
  readonly upstreamId: ArtifactId;
  readonly upstreamLabel: string;
  readonly upstreamPhase: PhaseId;
  readonly edgeKind: DependencyEdgeKind;
  readonly reason: string;
  /** Set if the artifact did not depend on this when it was last aligned. */
  readonly isNew?: true;
  /** The fingerprint that the upstream had when they were last aligned. */
  readonly reconciled?: string;
}

export interface ArtifactDriftNode {
  readonly id: ArtifactId;
  readonly kind: ArtifactKind;
  readonly collection?: string;
  readonly phase: PhaseId;
  readonly label: string;
  readonly contentHash: string;
  readonly drifted: boolean;
  readonly directUpstreams: readonly ArtifactId[];
  readonly directDownstreams: readonly ArtifactId[];
  readonly driftReasons: readonly DriftReason[];
  /** Why Reconcile leaves it out. The `noReconcile` of its collection. */
  readonly noReconcile?: string;
}

export interface InitiativeDriftReport {
  readonly nodes: readonly ArtifactDriftNode[];
  readonly edges: readonly ArtifactEdge[];
  readonly totalCount: number;
  readonly upToDateCount: number;
  readonly driftedCount: number;
  readonly driftedByPhase: Readonly<Record<PhaseId, number>>;
}

export interface DependencyEvaluationInput {
  readonly pages: readonly Page[];
  readonly records?: CollectionRecordsMap;
  readonly collections?: readonly CollectionSpec[];
  readonly templates?: readonly PageTemplate[];
  readonly playbook?: Playbook;
  readonly alignmentPolicy?: AlignmentPolicy;
}

export function pageArtifactId(slug: string): ArtifactId {
  return `page:${slug}`;
}

export function emptyDependencyBaseline(): DependencyBaseline {
  return { version: 1, artifacts: {} };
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
      contentHash: fingerprintText(
        JSON.stringify({
          title: p.title,
          summary: p.summary,
          body: p.body,
        }),
      ),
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

  // Placeholders, such as [[hyperagentic:diagram:login]]. A block is not a record.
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

const templatesOf = ({ templates, playbook }: DependencyEvaluationInput) =>
  templates ?? playbook?.templates ?? [];

/** The pages that say nothing yet, so nothing in them can be wrong. */
const unwrittenPagesOf = (
  input: DependencyEvaluationInput,
): ReadonlySet<ArtifactId> =>
  new Set(
    input.pages
      .filter((p) => isUnwritten(p, templatesOf(input)))
      .map((p) => pageArtifactId(p.slug)),
  );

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
  ) => {
    if (from === to) return;
    if (!knownIds.has(from) || !knownIds.has(to)) return;
    const key = `${from}->${to}`;
    const existing = edgeMap.get(key);
    const rank = (k: DependencyEdgeKind) =>
      k === "explicit" ? 3 : k === "reference" ? 2 : 1;
    if (!existing || rank(kind) > rank(existing.kind)) {
      edgeMap.set(key, { from, to, kind, reason });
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
      templates: templatesOf(input),
      ...(input.playbook ? { playbook: input.playbook } : {}),
    });
    for (const edge of extraEdges) {
      addEdge(edge.from, edge.to, edge.kind, edge.reason);
    }
  }

  return { rawNodes, edges: Array.from(edgeMap.values()) };
}

/** True if someone linked the two, and false if only the order of the phases connects them. */
export function isRecordedLink(edge: Pick<ArtifactEdge, "kind">): boolean {
  return edge.kind !== "phase-flow";
}

export function evaluateDependencyDrift(
  input: DependencyEvaluationInput,
  baseline: DependencyBaseline,
): InitiativeDriftReport {
  const { rawNodes, edges } = buildArtifactDependencyGraph(input);
  const nodeById = new Map(rawNodes.map((n) => [n.id, n]));
  const incomingByNode = new Map<ArtifactId, ArtifactEdge[]>();
  const outgoingByNode = new Map<ArtifactId, ArtifactEdge[]>();
  const unwritten = unwrittenPagesOf(input);

  for (const edge of edges) {
    const inc = incomingByNode.get(edge.to) ?? [];
    inc.push(edge);
    incomingByNode.set(edge.to, inc);

    const out = outgoingByNode.get(edge.from) ?? [];
    out.push(edge);
    outgoingByNode.set(edge.from, out);
  }

  const driftedByPhase: Record<PhaseId, number> = {};
  for (const p of input.playbook?.phases ?? []) {
    driftedByPhase[p.id] = 0;
  }

  const nodes: ArtifactDriftNode[] = rawNodes.map((raw) => {
    const baseEntry = baseline.artifacts[raw.id];
    const directIn = incomingByNode.get(raw.id) ?? [];
    const directOut = outgoingByNode.get(raw.id) ?? [];
    const driftReasons: DriftReason[] = [];

    if (baseEntry && !unwritten.has(raw.id)) {
      // Only direct links count. If a change matters further on, the artifact in between changes
      // as well, and that marks the next ones.
      for (const edge of directIn) {
        const upId = edge.from;
        const upNode = nodeById.get(upId);
        if (!upNode) continue;
        const recordedHash = baseEntry.reconciledInputs[upId];
        if (recordedHash !== undefined && recordedHash !== upNode.contentHash) {
          driftReasons.push({
            upstreamId: upId,
            upstreamLabel: upNode.label,
            upstreamPhase: upNode.phase,
            edgeKind: edge.kind,
            reason: edge.reason,
            reconciled: recordedHash,
          });
        } else if (recordedHash === undefined && baseline.artifacts[upId]) {
          driftReasons.push({
            upstreamId: upId,
            upstreamLabel: upNode.label,
            upstreamPhase: upNode.phase,
            edgeKind: edge.kind,
            reason: `New upstream dependency: ${edge.reason}`,
            isNew: true,
          });
        }
      }
    }

    const drifted = driftReasons.length > 0;
    if (drifted) {
      driftedByPhase[raw.phase] = (driftedByPhase[raw.phase] ?? 0) + 1;
    }

    return {
      id: raw.id,
      kind: raw.kind,
      ...(raw.collection ? { collection: raw.collection } : {}),
      phase: raw.phase,
      label: raw.label,
      contentHash: raw.contentHash,
      drifted,
      ...(raw.noReconcile ? { noReconcile: raw.noReconcile } : {}),
      directUpstreams: directIn.map((e) => e.from),
      directDownstreams: directOut.map((e) => e.to),
      driftReasons,
    };
  });

  const driftedCount = nodes.filter((n) => n.drifted).length;
  return {
    nodes,
    edges,
    totalCount: nodes.length,
    upToDateCount: nodes.length - driftedCount,
    driftedCount,
    driftedByPhase,
  };
}

/** The drifted artifacts that Reconcile can confirm. */
export function driftToReconcile(
  drift: Pick<InitiativeDriftReport, "nodes">,
): readonly ArtifactDriftNode[] {
  return drift.nodes.filter((n) => n.drifted && !n.noReconcile);
}

/** The current content of every artifact, and of what each one directly depends on. */
function readUpstreams(input: DependencyEvaluationInput) {
  const { rawNodes, edges } = buildArtifactDependencyGraph(input);
  const hashes = new Map(rawNodes.map((n) => [n.id, n.contentHash]));
  const incomingByNode = new Map<ArtifactId, ArtifactEdge[]>();
  for (const edge of edges) {
    const inc = incomingByNode.get(edge.to) ?? [];
    inc.push(edge);
    incomingByNode.set(edge.to, inc);
  }
  return {
    hashes,
    upstreamsOf: (id: ArtifactId): Record<ArtifactId, string> => {
      const map: Record<ArtifactId, string> = {};
      for (const { from: upId } of incomingByNode.get(id) ?? []) {
        const hash = hashes.get(upId);
        if (hash) map[upId] = hash;
      }
      return map;
    },
  };
}

function updateBaseline(
  { hashes, upstreamsOf }: ReturnType<typeof readUpstreams>,
  previous: DependencyBaseline,
  now: string,
  /** Returns the accepted inputs of an artifact, or null to keep the ones it has. */
  accept: (
    id: ArtifactId,
    accepted: Readonly<Record<ArtifactId, string>>,
  ) => Readonly<Record<ArtifactId, string>> | null,
): DependencyBaseline {
  const artifacts: Record<ArtifactId, ArtifactBaselineEntry> = {};
  for (const [id, contentHash] of hashes) {
    const prev = previous.artifacts[id];
    const inputs = prev ? accept(id, prev.reconciledInputs) : upstreamsOf(id);
    artifacts[id] = {
      contentHash,
      reconciledInputs: inputs ?? prev?.reconciledInputs ?? {},
      updatedAt: inputs || !prev ? now : prev.updatedAt,
    };
  }
  return { version: 1, artifacts };
}

/** Marks artifacts as aligned with everything they depend on. */
export function recordArtifactBaseline(
  input: DependencyEvaluationInput,
  previous: DependencyBaseline,
  reconciledIds: readonly ArtifactId[],
  now: string,
): DependencyBaseline {
  const graph = readUpstreams(input);
  const reconciled = new Set(reconciledIds);
  return updateBaseline(graph, previous, now, (id) =>
    reconciled.has(id) ? graph.upstreamsOf(id) : null,
  );
}

/** Reconciles each artifact with the given upstreams only, and leaves the others as they are. */
export function reconcileArtifactsWith(
  input: DependencyEvaluationInput,
  previous: DependencyBaseline,
  alignments: Readonly<Record<ArtifactId, readonly ArtifactId[]>>,
  now: string,
): DependencyBaseline {
  const graph = readUpstreams(input);
  return updateBaseline(graph, previous, now, (id, accepted) => {
    const upstreams = alignments[id];
    if (!upstreams) return null;
    const current = graph.upstreamsOf(id);
    const next = { ...accepted };
    for (const upId of upstreams) {
      const hash = current[upId];
      if (hash) next[upId] = hash;
    }
    return next;
  });
}

/**
 * Records that artifacts were saved. An artifact that was drifted stays drifted, because an
 * edit does not say that it takes the change into account. Only what the artifact depends on
 * since this save counts as known, and a new artifact starts out aligned. So does a page that
 * nobody had written before, because its author knows what it depends on now.
 */
export function recordSavedArtifacts(
  before: DependencyEvaluationInput,
  after: DependencyEvaluationInput,
  previous: DependencyBaseline,
  savedIds: readonly ArtifactId[],
  now: string,
): DependencyBaseline {
  const old = readUpstreams(before);
  const graph = readUpstreams(after);
  const saved = new Set(savedIds);
  const unwritten = unwrittenPagesOf(before);
  return updateBaseline(graph, previous, now, (id, accepted) => {
    if (!saved.has(id)) return null;
    const current = graph.upstreamsOf(id);
    if (!old.hashes.has(id) || unwritten.has(id)) return current;
    const known = old.upstreamsOf(id);
    const next = { ...accepted };
    for (const [upId, hash] of Object.entries(current)) {
      if (!(upId in known)) next[upId] = hash;
    }
    return next;
  });
}

/**
 * Records that an iteration was closed. What it changed itself counts as known: dependencies
 * that something got because a page left, and records that were cleaned up. Whatever was drifted
 * because of something that stays is still drifted.
 */
export function recordClosedIteration(
  before: DependencyEvaluationInput,
  after: DependencyEvaluationInput,
  previous: DependencyBaseline,
  now: string,
): DependencyBaseline {
  const old = readUpstreams(before);
  const graph = readUpstreams(after);
  return updateBaseline(graph, previous, now, (id, accepted) => {
    const known = old.upstreamsOf(id);
    const next = { ...accepted };
    for (const [upId, hash] of Object.entries(graph.upstreamsOf(id))) {
      const hashBefore = known[upId];
      if (hashBefore === undefined || accepted[upId] === hashBefore) {
        next[upId] = hash;
      }
    }
    return Object.entries(next).every(([upId, hash]) => accepted[upId] === hash)
      ? null
      : next;
  });
}

export function listDriftedArtifactsInPhaseOrder(
  report: InitiativeDriftReport,
  orderedPhaseIds: readonly PhaseId[] = [],
): readonly ArtifactDriftNode[] {
  const phaseRank = new Map(orderedPhaseIds.map((p, idx) => [p, idx]));
  return report.nodes
    .filter((n) => n.drifted)
    .sort(
      (a, b) => (phaseRank.get(a.phase) ?? 99) - (phaseRank.get(b.phase) ?? 99),
    );
}

export interface DerivePageStatesInput {
  readonly pages: readonly Page[];
  readonly drift: InitiativeDriftReport;
  readonly records?: CollectionRecordsMap;
  readonly recordedMeasuresCount?: number;
  readonly recordedMeasureIds?: readonly string[];
  readonly iterations?: readonly Iteration[];
  readonly playbook?: Playbook;
  readonly alignmentPolicy?: AlignmentPolicy;
}

/**
 * Pure Core alignment state derivation:
 * Delegates to the active Playbook's `AlignmentPolicy.evaluateAlignment` hook when provided,
 * otherwise evaluates declarative `settleRules` (defaulting to undrifted non-empty pages -> aligned/settled).
 */
export function derivePageStates(
  input: DerivePageStatesInput,
): Readonly<Record<string, PageState>> {
  const policy = input.alignmentPolicy ?? input.playbook?.alignment;
  if (policy?.evaluateAlignment) {
    return policy.evaluateAlignment({
      pages: input.pages,
      drift: input.drift,
      records: input.records ?? {},
      recordedMeasuresCount: input.recordedMeasuresCount ?? 0,
      recordedMeasureIds: input.recordedMeasureIds ?? [],
      iterations: input.iterations ?? [],
      ...(input.playbook ? { playbook: input.playbook } : {}),
    });
  }

  const driftByPage = new Map<string, boolean>();
  for (const node of input.drift.nodes) {
    if (node.kind === "page" && node.id.startsWith("page:")) {
      driftByPage.set(node.id.slice(5), node.drifted);
    }
  }

  const settleRules = policy?.settleRules ?? [];
  const allRulesMet = settleRules.every((rule) => {
    switch (rule.kind) {
      case "no-drift":
        return input.drift.driftedCount === 0;
      case "collection-min-count": {
        const list = input.records?.[rule.collection] ?? [];
        return list.length >= rule.minCount;
      }
      case "collection-field-equals": {
        const list = input.records?.[rule.collection] ?? [];
        if (list.length === 0) return rule.allowEmpty ?? false;
        return list.every(
          (rec: CollectionRecord) => rec.data[rule.field] === rule.value,
        );
      }
      case "measures-recorded":
        return (input.recordedMeasuresCount ?? 0) >= (rule.minCount ?? 1);
      default:
        return false;
    }
  });

  const result: Record<string, PageState> = {};
  for (const page of input.pages) {
    const isDrifted = driftByPage.get(page.slug) ?? false;
    if (isDrifted || !page.body.trim()) {
      result[page.slug] = "open";
    } else if (settleRules.length > 0 && allRulesMet) {
      result[page.slug] = "settled";
    } else {
      result[page.slug] = "aligned";
    }
  }
  return result;
}

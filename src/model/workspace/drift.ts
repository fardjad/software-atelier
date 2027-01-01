import type { ActorRef } from "../access/index.ts";
import {
  type ArtifactEdge,
  type ArtifactId,
  type ArtifactKind,
  buildArtifactDependencyGraph,
  type DependencyEdgeKind,
  type DependencyEvaluationInput,
  pageArtifactId,
  templatesOf,
} from "./artifact-graph.ts";
import type { Iteration, PhaseId } from "./initiative.ts";
import { isUnwritten } from "./templates.ts";

export interface ArtifactBaselineEntry {
  readonly contentHash: string;
  readonly reconciledInputs: Readonly<Record<ArtifactId, string>>;
  readonly updatedAt: string;
  /** Who reconciled it last. */
  readonly reconciledBy?: ActorRef;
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
  /** Who reconciled it last. */
  readonly reconciledBy?: ActorRef;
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

export function emptyDependencyBaseline(): DependencyBaseline {
  return { version: 1, artifacts: {} };
}

/** The pages that say nothing yet, so nothing in them can be wrong. */
const unwrittenPagesOf = (
  input: DependencyEvaluationInput,
): ReadonlySet<ArtifactId> =>
  new Set(
    input.pages
      .filter((p) => isUnwritten(p, templatesOf(input)))
      .map((p) => pageArtifactId(p.slug)),
  );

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
      ...(baseEntry?.reconciledBy
        ? { reconciledBy: baseEntry.reconciledBy }
        : {}),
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
    partsOf: (id: ArtifactId): readonly ArtifactId[] =>
      (incomingByNode.get(id) ?? []).filter((e) => e.isPart).map((e) => e.from),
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
  /** Set if this is about reconciling, and not about saving. */
  reconciler?: { readonly actor: ActorRef | undefined },
): DependencyBaseline {
  const artifacts: Record<ArtifactId, ArtifactBaselineEntry> = {};
  for (const [id, contentHash] of hashes) {
    const prev = previous.artifacts[id];
    const inputs = prev ? accept(id, prev.reconciledInputs) : upstreamsOf(id);
    const reconciledBy =
      inputs && prev && reconciler ? reconciler.actor : prev?.reconciledBy;
    artifacts[id] = {
      contentHash,
      reconciledInputs: inputs ?? prev?.reconciledInputs ?? {},
      updatedAt: (inputs && reconciler) || !prev ? now : prev.updatedAt,
      ...(reconciledBy ? { reconciledBy } : {}),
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
  actor?: ActorRef,
): DependencyBaseline {
  const graph = readUpstreams(input);
  const reconciled = new Set(reconciledIds);
  return updateBaseline(
    graph,
    previous,
    now,
    (id) => (reconciled.has(id) ? graph.upstreamsOf(id) : null),
    { actor },
  );
}

/** Reconciles each artifact with the given upstreams only, and leaves the others as they are. */
export function reconcileArtifactsWith(
  input: DependencyEvaluationInput,
  previous: DependencyBaseline,
  alignments: Readonly<Record<ArtifactId, readonly ArtifactId[]>>,
  now: string,
  actor?: ActorRef,
): DependencyBaseline {
  const graph = readUpstreams(input);
  const accept = (
    id: ArtifactId,
    accepted: Readonly<Record<ArtifactId, string>>,
  ) => {
    const upstreams = alignments[id];
    if (!upstreams) return null;
    const current = graph.upstreamsOf(id);
    const next = { ...accepted };
    for (const upId of upstreams) {
      const hash = current[upId];
      if (hash) next[upId] = hash;
    }
    return next;
  };
  return updateBaseline(graph, previous, now, accept, { actor });
}

/**
 * Records that artifacts were saved. An artifact that was drifted stays drifted, because an
 * edit does not say that it takes the change into account. Only what the artifact depends on
 * since this save counts as known, and a new artifact starts out aligned. So does a page that
 * nobody had written before, because its author knows what it depends on now. A part that
 * something gets counts as known there.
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
    const current = graph.upstreamsOf(id);
    if (!saved.has(id)) {
      const known = old.upstreamsOf(id);
      const added = graph
        .partsOf(id)
        .filter((part) => saved.has(part) && !(part in known));
      if (added.length === 0) return null;
      return {
        ...accepted,
        ...Object.fromEntries(added.map((part) => [part, current[part] ?? ""])),
      };
    }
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
 * What the artifacts that leave were last compared with, and the others with the ones that leave.
 * If the archive itself changes something that stays, such as the plan, that counts as known.
 */
export function comparedWith(
  before: DependencyEvaluationInput,
  after: DependencyEvaluationInput,
  { artifacts }: DependencyBaseline,
  gone: ReadonlySet<ArtifactId>,
): Readonly<Record<ArtifactId, Readonly<Record<ArtifactId, string>>>> {
  const old = readUpstreams(before).hashes;
  const now = readUpstreams(after).hashes;
  return Object.fromEntries(
    Object.entries(artifacts)
      .map(([id, { reconciledInputs }]) => {
        const inputs = Object.entries(reconciledInputs)
          .filter(([upId]) => gone.has(id) || gone.has(upId))
          .map(([upId, hash]) => [
            upId,
            hash === old.get(upId) ? (now.get(upId) ?? hash) : hash,
          ]);
        return [id, Object.fromEntries(inputs)] as const;
      })
      .filter(([id, inputs]) => gone.has(id) || Object.keys(inputs).length > 0),
  );
}

/**
 * Records that pages were archived. What it changed itself counts as known: dependencies
 * that something got because a page left, and records that were cleaned up. Whatever was drifted
 * because of something that stays is still drifted.
 */
export function recordArchived(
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

/**
 * Records that pages came back. They are compared with what they were compared with before they
 * left. Nothing that stayed gets drifted by this, unless it was already because of one of them.
 */
export function recordUnarchived(
  before: DependencyEvaluationInput,
  after: DependencyEvaluationInput,
  previous: DependencyBaseline,
  /** What the iterations say about the artifacts that come back, with when each one was closed. */
  kept: readonly {
    readonly closedAt: string;
    readonly back: ReadonlySet<ArtifactId>;
    readonly builtOn: NonNullable<Iteration["builtOn"]>;
  }[],
  now: string,
): DependencyBaseline {
  const old = readUpstreams(before);
  const graph = readUpstreams(after);
  const artifacts = { ...previous.artifacts };
  for (const [id, contentHash] of graph.hashes) {
    if (old.hashes.has(id)) continue;
    artifacts[id] = { contentHash, reconciledInputs: {}, updatedAt: now };
  }
  const comparedBefore = (id: ArtifactId, upId: ArtifactId) => {
    const own = kept.find(({ back }) => back.has(id));
    if (own) return own.builtOn[id]?.[upId];
    const other = kept.find(({ back }) => back.has(upId));
    // Somebody looked at it since, and it was fine without the page.
    const isNewer =
      !other || (previous.artifacts[id]?.updatedAt ?? "") > other.closedAt;
    return isNewer ? undefined : other.builtOn[id]?.[upId];
  };
  return updateBaseline(
    graph,
    { version: 1, artifacts },
    now,
    (id, accepted) => {
      const known = old.upstreamsOf(id);
      const next = { ...accepted };
      for (const [upId, hash] of Object.entries(graph.upstreamsOf(id))) {
        if (upId in known) {
          if (accepted[upId] === known[upId]) next[upId] = hash;
        } else {
          const compared = comparedBefore(id, upId);
          next[upId] =
            compared === undefined || compared === old.hashes.get(upId)
              ? hash
              : compared;
        }
      }
      return Object.entries(next).every(([up, hash]) => accepted[up] === hash)
        ? null
        : next;
    },
  );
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

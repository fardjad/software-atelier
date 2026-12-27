import {
  type AgentCatalog,
  type AgentContribution,
  CORE_AGENTS,
  extendAgentCatalog,
} from "./agents.ts";
import type {
  CollectionRecord,
  CollectionRecordsMap,
  CollectionSpec,
} from "./collections.ts";
import type { ArtifactEdge, InitiativeDriftReport } from "./dependencies.ts";
import type { Operation } from "./operations.ts";
import type { TaskSourceHandler } from "./tasks.ts";
import type { DocumentTemplate, DocumentType } from "./templates.ts";
import { mergeDocumentTemplates } from "./templates.ts";
import type {
  ValidationIssue,
  WorkspaceValidationInput,
} from "./validation.ts";
import type {
  ArchivedIteration,
  ArchivedIterationPage,
  Comment,
  IterationState,
  PageDocument,
  PhaseId,
  WorkspaceConfig,
} from "./workspace.ts";

export type PhaseCompletionRule =
  | {
      readonly kind: "doc-type-progressed";
      readonly docType: DocumentType;
      readonly minCount: number;
    }
  | {
      readonly kind: "collection-min-count";
      readonly collection: string;
      readonly minCount: number;
      readonly phaseScoped?: boolean;
    }
  | {
      readonly kind: "collection-field-zero";
      readonly collection: string;
      readonly field: string;
      readonly value: unknown;
      readonly phaseScoped?: boolean;
    }
  | {
      readonly kind: "collection-field-present";
      readonly collection: string;
      readonly field: string;
      readonly equals?: unknown;
      readonly minArrayLength?: number;
    }
  | {
      readonly kind: "linked-to-phase";
      readonly sourcePhases: readonly PhaseId[];
      readonly sourceDocTypes?: readonly DocumentType[];
      readonly targetDocTypes?: readonly DocumentType[];
    };

export interface PhaseCompletionCriterion {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly rule: PhaseCompletionRule;
}

export interface EvaluatedCriterion {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly met: boolean;
  readonly detail: string;
}

export interface PhaseCompletionSummary {
  readonly criteria: readonly EvaluatedCriterion[];
  readonly metCount: number;
  readonly totalCount: number;
  readonly percent: number;
}

export interface PhaseFrontPageSpec {
  readonly goal: string;
  readonly instructions: string;
  readonly outcomes: readonly string[];
}

export interface PlaybookPhase {
  readonly id: PhaseId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description?: string;
  readonly order: number;
  readonly defaultEnabled: boolean;
  readonly frontPage: PhaseFrontPageSpec;
  readonly completionCriteria: readonly PhaseCompletionCriterion[];
}

export interface PlaybookTemplateDependency {
  readonly fromDocType: DocumentType;
  readonly dependsOnDocType: DocumentType;
  readonly reason: string;
}

export interface PlaybookPhaseFlowEdge {
  readonly from: PhaseId;
  readonly to: PhaseId;
  readonly reason?: string;
}

export type DeclarativeSettleRule =
  | { readonly kind: "no-drift" }
  | {
      readonly kind: "collection-min-count";
      readonly collection: string;
      readonly minCount: number;
    }
  | {
      readonly kind: "collection-field-equals";
      readonly collection: string;
      readonly field: string;
      readonly value: unknown;
      readonly allowEmpty?: boolean;
    }
  | { readonly kind: "measures-recorded"; readonly minCount?: number };

export interface AlignmentEdgeContext {
  readonly pages: readonly PageDocument[];
  readonly records: CollectionRecordsMap;
  readonly templates: readonly DocumentTemplate[];
  readonly playbook?: Playbook;
}

export interface AlignmentEvalContext {
  readonly pages: readonly PageDocument[];
  readonly drift: InitiativeDriftReport;
  readonly records: CollectionRecordsMap;
  readonly recordedMeasuresCount: number;
  readonly playbook?: Playbook;
}

export interface AlignmentPolicy {
  readonly phaseFlow?: readonly PlaybookPhaseFlowEdge[];
  readonly templateDependencies?: readonly PlaybookTemplateDependency[];
  readonly settleRules?: readonly DeclarativeSettleRule[];
  readonly computeExtraEdges?: (
    ctx: AlignmentEdgeContext,
  ) => readonly ArtifactEdge[];
  readonly evaluateAlignment?: (
    ctx: AlignmentEvalContext,
  ) => Readonly<Record<string, IterationState>>;
}

export interface ArchiveCloseContext {
  readonly pagesToArchive: readonly PageDocument[];
  readonly records: CollectionRecordsMap;
  readonly collections: readonly CollectionSpec[];
  readonly playbook: Playbook;
  readonly upsertRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
  readonly deleteRecord: (collection: string, id: string) => Promise<void>;
}

export interface ArchiveCloseResult {
  readonly collections?: Readonly<Record<string, readonly string[]>>;
  readonly artifacts?: Readonly<Record<string, unknown>>;
}

export interface ArchivePolicy {
  readonly stageConnectors?: Readonly<Record<PhaseId, string>>;
  readonly snapshotCollections?: readonly string[];
  readonly onCloseIteration?: (
    ctx: ArchiveCloseContext,
  ) => Promise<ArchiveCloseResult> | ArchiveCloseResult;
}

/**
 * Storage-agnostic logical migration context passed to Playbook migration steps.
 * Playbooks never receive filesystem paths or database handles.
 */
export interface LogicalMigrationContext {
  readonly config: WorkspaceConfig;
  readonly pages: readonly PageDocument[];
  readonly iterations: readonly ArchivedIteration[];
  readonly listRecords: (
    collection: string,
  ) => Promise<readonly CollectionRecord[]>;
  readonly upsertRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
  readonly deleteRecord: (collection: string, id: string) => Promise<void>;
  readonly savePage: (page: PageDocument) => Promise<void>;
  readonly saveIteration: (iteration: ArchivedIteration) => Promise<void>;
  readonly updateConfig: (
    patch: Partial<
      Pick<
        WorkspaceConfig,
        "enabledPhases" | "playbookVersion" | "title" | "goal"
      >
    >,
  ) => Promise<void>;
}

export interface PlaybookMigrationStep {
  readonly id: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly kind: "deterministic" | "llm-assisted";
  readonly summary: string;
  readonly applies?: (ctx: {
    readonly config: WorkspaceConfig;
    readonly pages: readonly PageDocument[];
    readonly iterations: readonly ArchivedIteration[];
    readonly records: CollectionRecordsMap;
  }) => boolean;
  readonly apply?: (ctx: LogicalMigrationContext) => Promise<void> | void;
  readonly llmPrompt?: (ctx: {
    readonly config: WorkspaceConfig;
    readonly pages: readonly PageDocument[];
    readonly iterations: readonly ArchivedIteration[];
    readonly records: CollectionRecordsMap;
  }) => string | null;
}

export type PlaybookValidator = (
  input: WorkspaceValidationInput,
) => readonly ValidationIssue[];

export interface PlaybookSidebarViewManifest {
  readonly id: string;
  readonly label: string;
  readonly collection?: string;
  readonly phase?: PhaseId;
  readonly order?: number;
}

export interface Playbook {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: string;
  /** Optional target playbook ID when an Extension extends an existing Playbook. */
  readonly extendsPlaybookId?: string;
  /** Phases that remain enabled on every initiative instantiated from this Playbook. */
  readonly requiredPhases?: readonly PhaseId[];
  /** Phases counted as upstream/high-leverage critique in Core Impact telemetry. */
  readonly highLeveragePhases?: readonly PhaseId[];
  /** Intra-phase or cross-template dependency edges declared by this Playbook. */
  readonly templateDependencies?: readonly PlaybookTemplateDependency[];
  readonly phases: readonly PlaybookPhase[];
  readonly templates: readonly DocumentTemplate[];
  readonly sidebarViews?: readonly PlaybookSidebarViewManifest[];
  readonly alignment?: AlignmentPolicy;
  readonly archive?: ArchivePolicy;
  readonly skillFragment?: string;
  readonly source: "builtin" | "custom";
}

/** Where a change was made. `agent` is a built-in agent, which never speaks for the user. */
export type ChangeOrigin = "browser" | "cli" | "agent";

/** Everything a Playbook can look at before one of its records is saved. */
export interface RecordSaveContext {
  readonly collection: string;
  readonly id: string;
  /** The data as it was passed in, so a missing field can be told apart from a default. */
  readonly input: Readonly<Record<string, unknown>>;
  /** The data after the collection validated it. */
  readonly data: Readonly<Record<string, unknown>>;
  readonly previous: CollectionRecord | null;
  readonly records: CollectionRecordsMap;
  readonly comments: readonly Comment[];
  readonly origin: ChangeOrigin;
  /** What the user typed to the agent that saves this, with the oldest first. */
  readonly messages: readonly UserMessage[];
}

/** What an agent wants to know from the user. */
export interface AskedQuestion {
  readonly title: string;
  readonly text: string;
  /** Without options, the user writes the answer. */
  readonly options: readonly {
    readonly label: string;
    readonly description?: string;
    readonly recommended?: boolean;
  }[];
}

/** Turns questions of agents into records of a Playbook, and answers into changes to them. */
export interface QuestionSupport {
  readonly collection: string;
  readonly create: (
    question: AskedQuestion,
  ) => Readonly<Record<string, unknown>>;
  readonly read: (record: CollectionRecord) => AskedQuestion;
  /** `selected` are positions in the options. */
  readonly answer: (
    record: CollectionRecord,
    answer: { readonly selected: readonly number[]; readonly text: string },
  ) => Readonly<Record<string, unknown>>;
  /** The answer in the words of the user. */
  readonly answerText: (record: CollectionRecord) => string;
}

export interface UserMessage {
  /** The id of what the agent did then, a dot, and a number. */
  readonly id: string;
  readonly text: string;
  readonly at: string;
}

/**
 * Unified public contract implemented identically by the Embedded Playbook and any Extension.
 */
export interface PlaybookBundle {
  readonly manifest: Playbook;
  readonly collections: readonly CollectionSpec[];
  readonly alignment?: AlignmentPolicy;
  readonly archive?: ArchivePolicy;
  readonly migrations?: readonly PlaybookMigrationStep[];
  readonly validators?: readonly PlaybookValidator[];
  /** What agents can do in one call in an initiative that uses this Playbook. */
  readonly operations?: readonly Operation[];
  /** The agents that Atelier can run in an initiative that uses this Playbook. */
  readonly agents?: AgentContribution;
  /**
   * Tells Core that a record a task waits for is settled, such as an answered question.
   */
  readonly isRecordSettled?: (record: CollectionRecord) => boolean;
  /** How a built-in agent asks the user something. Without it, agents cannot wait for an answer. */
  readonly questions?: QuestionSupport;
  /** Connects records of this Playbook, such as plan steps, to the tasks of agents. */
  readonly taskSources?: readonly TaskSourceHandler[];
  /**
   * Runs before Core saves a record, whichever way it is saved. Returns the data to save, or
   * throws an error that explains why the record cannot be saved.
   */
  readonly checkRecordSave?: (
    ctx: RecordSaveContext,
  ) => Readonly<Record<string, unknown>>;
  /**
   * Optional server route registration hook. Core mounts a scoped sub-router strictly at
   * `/api/ext/<namespace>/` (never passing root `app` or workspace filesystem paths).
   */
  readonly registerServerRoutes?: (ctx: unknown) => void | Promise<void>;
}

export interface PhaseEvaluationContext {
  readonly phase: PhaseId;
  readonly pages: readonly PageDocument[];
  readonly records: CollectionRecordsMap;
  readonly collections?: readonly CollectionSpec[];
}

export function evaluatePhaseCompletion(
  playbookPhase: PlaybookPhase,
  ctx: PhaseEvaluationContext,
): PhaseCompletionSummary {
  const specById = new Map((ctx.collections ?? []).map((s) => [s.id, s]));

  const criteria: EvaluatedCriterion[] = playbookPhase.completionCriteria.map(
    (c) => {
      const r = c.rule;
      switch (r.kind) {
        case "doc-type-progressed": {
          const matching = ctx.pages.filter((p) => p.docType === r.docType);
          const progressed = matching.filter((p) => p.body.trim().length > 0);
          const met = progressed.length >= r.minCount;
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met,
            detail: `${progressed.length}/${r.minCount} drafted (${matching.length} total)`,
          };
        }
        case "collection-min-count": {
          const all = ctx.records[r.collection] ?? [];
          const spec = specById.get(r.collection);
          const scoped = r.phaseScoped
            ? all.filter((rec) => {
                const p =
                  spec?.summarize(rec.data, rec.id).phase ??
                  (typeof rec.data.phase === "string"
                    ? rec.data.phase
                    : undefined);
                return p === ctx.phase;
              })
            : all;
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met: scoped.length >= r.minCount,
            detail: `${scoped.length}/${r.minCount} ${r.collection}`,
          };
        }
        case "collection-field-zero": {
          const all = ctx.records[r.collection] ?? [];
          const scoped = r.phaseScoped
            ? all.filter(
                (rec) =>
                  typeof rec.data.phase === "string" &&
                  rec.data.phase === ctx.phase,
              )
            : all;
          const matching = scoped.filter(
            (rec) => rec.data[r.field] === r.value,
          ).length;
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met: matching === 0,
            detail:
              scoped.length === 0
                ? "0 matching"
                : `${matching} matching / ${scoped.length} total`,
          };
        }
        case "collection-field-present": {
          const all = ctx.records[r.collection] ?? [];
          const first = all[0]?.data;
          const fieldVal = first ? first[r.field] : undefined;
          let met = false;
          let detail = "not present";
          if (r.minArrayLength !== undefined) {
            const len = Array.isArray(fieldVal) ? fieldVal.length : 0;
            met = len >= r.minArrayLength;
            detail = `${len}/${r.minArrayLength} ${r.field}`;
          } else if (r.equals !== undefined) {
            met = fieldVal === r.equals;
            detail =
              fieldVal !== undefined
                ? `${r.field}: ${String(fieldVal)}`
                : "not set";
          } else {
            met =
              fieldVal !== undefined && fieldVal !== null && fieldVal !== "";
            detail = met ? `${r.field}: ${String(fieldVal)}` : "not set";
          }
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met,
            detail,
          };
        }
        case "linked-to-phase": {
          const sourcePhases = new Set(r.sourcePhases);
          const sourceDocTypes = r.sourceDocTypes
            ? new Set(r.sourceDocTypes)
            : null;
          const upstreamSlugs = new Set(
            ctx.pages
              .filter(
                (p) =>
                  sourcePhases.has(p.phase) ||
                  (sourceDocTypes?.has(p.docType) ?? false),
              )
              .map((p) => p.slug),
          );
          const candidates = ctx.pages.filter(
            (p) =>
              p.phase === ctx.phase &&
              p.body.trim().length > 0 &&
              (!r.targetDocTypes || r.targetDocTypes.includes(p.docType)),
          );
          if (upstreamSlugs.size === 0) {
            return {
              id: c.id,
              label: c.label,
              ...(c.description ? { description: c.description } : {}),
              met: false,
              detail: "0 upstream pages to link to",
            };
          }
          if (candidates.length === 0) {
            return {
              id: c.id,
              label: c.label,
              ...(c.description ? { description: c.description } : {}),
              met: false,
              detail: "0 progressed pages yet",
            };
          }
          const isLinked = (page: PageDocument): boolean => {
            for (const dep of page.dependsOn ?? []) {
              const slug = dep.startsWith("page:") ? dep.slice(5) : dep;
              if (upstreamSlugs.has(slug)) return true;
            }
            for (const m of page.body.matchAll(
              /\bpage:([a-z0-9][a-z0-9-]*)/gi,
            )) {
              if (m[1] && upstreamSlugs.has(m[1])) return true;
            }
            return false;
          };
          const unlinked = candidates.filter((p) => !isLinked(p));
          const linkedCount = candidates.length - unlinked.length;
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met: unlinked.length === 0,
            detail:
              unlinked.length === 0
                ? `${linkedCount}/${candidates.length} linked upstream`
                : `${linkedCount}/${candidates.length} linked (missing: ${unlinked.map((p) => p.slug).join(", ")})`,
          };
        }
        default:
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met: false,
            detail: "unsupported rule",
          };
      }
    },
  );

  const metCount = criteria.filter((c) => c.met).length;
  const totalCount = criteria.length;
  const percent =
    totalCount === 0 ? 100 : Math.round((metCount / totalCount) * 100);
  return { criteria, metCount, totalCount, percent };
}

export function mergePlaybooks(
  registeredPlaybooks: readonly Playbook[],
  extensionPlaybooks: readonly Playbook[],
  extensionTemplatesByPlaybook: Readonly<
    Record<string, readonly DocumentTemplate[]>
  > = {},
): readonly Playbook[] {
  const byId = new Map<string, Playbook>();
  for (const pb of registeredPlaybooks) {
    const extra = extensionTemplatesByPlaybook[pb.id] ?? [];
    byId.set(pb.id, {
      ...pb,
      templates: mergeDocumentTemplates(pb.templates, extra),
    });
  }
  for (const ext of extensionPlaybooks) {
    const base = ext.extendsPlaybookId
      ? byId.get(ext.extendsPlaybookId)
      : undefined;
    if (base) {
      byId.set(base.id, {
        ...base,
        templates: mergeDocumentTemplates(base.templates, ext.templates),
      });
      continue;
    }
    const extra = extensionTemplatesByPlaybook[ext.id] ?? [];
    byId.set(ext.id, {
      ...ext,
      templates: mergeDocumentTemplates(ext.templates, extra),
      source: "custom",
    });
  }
  return Array.from(byId.values());
}

export function resolvePlaybook(
  playbookId: string | undefined,
  playbooks: readonly Playbook[],
  fallback?: Playbook,
): Playbook {
  const resolved =
    playbooks.find((p) => p.id === playbookId) ?? playbooks[0] ?? fallback;
  if (!resolved) {
    throw new Error(
      `No playbooks registered (requested "${playbookId ?? "default"}")`,
    );
  }
  return resolved;
}

export function toArchivedIterationPage(
  page: PageDocument,
): ArchivedIterationPage {
  return {
    slug: page.slug,
    phase: page.phase,
    docType: page.docType,
    title: page.title,
    summary: page.summary,
    body: page.body,
  };
}

/** The agents of Core, of a Playbook, and of the extensions of that Playbook, in this order. */
export function agentCatalogOf(
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): AgentCatalog {
  return [
    ...bundles.filter((b) => b.manifest.id === playbookId),
    ...bundles.filter((b) => b.manifest.extendsPlaybookId === playbookId),
  ].reduce(
    (catalog, { agents }) => extendAgentCatalog(catalog, agents ?? {}),
    CORE_AGENTS,
  );
}

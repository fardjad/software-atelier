import type {
  CollectionRecord,
  CollectionRecordsMap,
  CollectionSpec,
} from "./collections.ts";
import type { ArtifactEdge, InitiativeDriftReport } from "./dependencies.ts";
import type {
  Comment,
  Iteration,
  IterationPage,
  Page,
  PageState,
  PhaseId,
} from "./initiative.ts";
import type { Operation } from "./operations.ts";
import {
  CORE_ROLES,
  extendRoleCatalog,
  type RoleCatalog,
  type RoleContribution,
} from "./roles.ts";
import type { TaskOriginHandler } from "./tasks.ts";
import type { PageTemplate, PageType } from "./templates.ts";
import { mergePageTemplates } from "./templates.ts";
import type { ValidationInput, ValidationIssue } from "./validation.ts";

export type PhaseCompletionRule =
  | {
      readonly kind: "page-type-progressed";
      readonly pageType: PageType;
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
      readonly sourcePageTypes?: readonly PageType[];
      readonly targetPageTypes?: readonly PageType[];
    };

export interface CompletionCriterion {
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

export interface PhaseCoverSpec {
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
  readonly cover: PhaseCoverSpec;
  readonly completionCriteria: readonly CompletionCriterion[];
}

export interface PlaybookTemplateDependency {
  readonly fromPageType: PageType;
  readonly dependsOnPageType: PageType;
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
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly templates: readonly PageTemplate[];
  readonly playbook?: Playbook;
}

export interface AlignmentEvalContext {
  readonly pages: readonly Page[];
  readonly drift: InitiativeDriftReport;
  readonly records: CollectionRecordsMap;
  readonly recordedMeasuresCount: number;
  /** The measures with a result, also those of earlier plans. */
  readonly recordedMeasureIds: readonly string[];
  readonly iterations: readonly Iteration[];
  readonly playbook?: Playbook;
}

/** Something that belongs to a group and is not a page of it, such as a step of the work. */
export interface PageGroupLink {
  readonly id: string;
  readonly title: string;
  /** The slug of the page that shows it, if there is one. */
  readonly page?: string;
  /** The element on this page to scroll to. */
  readonly anchor?: string;
  readonly done: boolean;
}

/** Pages that belong together although they are in different phases. */
export interface PageGroup {
  /** The slug of its main page. */
  readonly id: string;
  /** The slugs of all its pages, with the main page first. A page can be in several groups. */
  readonly pages: readonly string[];
  readonly state: PageState;
  /** What is missing first. */
  readonly gap?: string;
  readonly links: readonly PageGroupLink[];
}

export interface PageGrouping {
  /** The name of the choice to show the pages like this, such as "By customer". */
  readonly label: string;
  readonly groups: readonly PageGroup[];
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
  ) => Readonly<Record<string, PageState>>;
  /** Groups pages across phases. */
  readonly groupPages?: (ctx: AlignmentEvalContext) => PageGrouping;
  /** The slugs of the pages that the user can archive although they are not settled. */
  readonly listAddablePages?: (ctx: AlignmentEvalContext) => readonly string[];
}

export interface IterationCloseContext {
  /** The pages that stay in their phases. */
  readonly remainingPages: readonly Page[];
  readonly pagesToArchive: readonly Page[];
  /** Pages of an archived group that stay. The iteration gets a copy of them. */
  readonly copies: readonly Page[];
  /** The groups that are archived. */
  readonly groups: readonly PageGroup[];
  /** The iterations before this one. */
  readonly iterations: readonly Iteration[];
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

export interface IterationCloseResult {
  readonly collections?: Readonly<Record<string, readonly string[]>>;
  readonly artifacts?: Readonly<Record<string, unknown>>;
}

export interface ArchivePolicy {
  readonly stageConnectors?: Readonly<Record<PhaseId, string>>;
  readonly snapshotCollections?: readonly string[];
  readonly onCloseIteration?: (
    ctx: IterationCloseContext,
  ) => Promise<IterationCloseResult> | IterationCloseResult;
}

/** What a coding agent has to change in the stored data of the version before this one. */
export interface DataUpgrade {
  /** The version that the data has afterwards. */
  readonly to: number;
  /** Instructions in Markdown for the data in Git, with paths from the workspace folder. */
  readonly git?: string;
  /** The same for the data in `.local/`, which every machine has for itself. */
  readonly local?: string;
}

export type PlaybookValidator = (
  input: ValidationInput,
) => readonly ValidationIssue[];

export interface OwnedValidator {
  readonly playbook: string;
  readonly validate: PlaybookValidator;
}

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
  /** The version of the data that it stores. It only changes when existing data has to change. */
  readonly dataVersion?: number;
  /** What changed in each version of the data, for the agent that upgrades a workspace. */
  readonly upgrades?: readonly DataUpgrade[];
  /** Ids that it had before, so that initiatives with one of them still find the instructions. */
  readonly earlierIds?: readonly string[];
  /** Optional target playbook ID when an Extension extends an existing Playbook. */
  readonly extendsPlaybookId?: string;
  /** Phases that remain enabled on every initiative instantiated from this Playbook. */
  readonly requiredPhases?: readonly PhaseId[];
  /** Phases counted as upstream/high-leverage critique in Atelier Impact. */
  readonly highLeveragePhases?: readonly PhaseId[];
  /** Intra-phase or cross-template dependency edges declared by this Playbook. */
  readonly templateDependencies?: readonly PlaybookTemplateDependency[];
  readonly phases: readonly PlaybookPhase[];
  readonly templates: readonly PageTemplate[];
  readonly sidebarViews?: readonly PlaybookSidebarViewManifest[];
  readonly alignment?: AlignmentPolicy;
  readonly archive?: ArchivePolicy;
  readonly skillFragment?: string;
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
  readonly pages: readonly Page[];
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  readonly comments: readonly Comment[];
  readonly origin: ChangeOrigin;
  /** What the user typed to the agent that saves this, with the oldest first. */
  readonly messages: readonly UserMessage[];
}

export interface RecordDeleteContext {
  readonly collection: string;
  readonly record: CollectionRecord;
  readonly pages: readonly Page[];
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
}

/** What an agent asks the user. */
export interface UserRequest {
  readonly title: string;
  readonly text: string;
  /** Without options, the user writes the reply. */
  readonly options: readonly {
    readonly label: string;
    readonly description?: string;
    readonly recommended?: boolean;
  }[];
}

/** What the user replied to a UserRequest. `selected` are positions in the options. */
export interface UserReply {
  readonly selected: readonly number[];
  readonly text: string;
}

/** One collection of records that a task can wait for. */
export interface AwaitedRecordSupport {
  readonly collection?: string;
  /** When the record needs no further reply. */
  readonly isSettled?: (record: CollectionRecord) => boolean;
  /** Another name for `isSettled`, kept for a Playbook that writes it this way. */
  readonly settled?: (record: CollectionRecord) => boolean;
  /** What an agent asks, as the data of a new record of this collection. */
  readonly create?: (
    userRequest: UserRequest,
  ) => Readonly<Record<string, unknown>>;
  /** What an agent asked, as a user request. */
  readonly read?: (record: CollectionRecord) => UserRequest;
  /** Saves the reply in the record. */
  readonly reply?: (
    record: CollectionRecord,
    reply: UserReply,
  ) => Readonly<Record<string, unknown>>;
  /** Another name for `reply`. */
  readonly answer?: (
    record: CollectionRecord,
    reply: UserReply,
  ) => Readonly<Record<string, unknown>>;
  /** The reply in the words of the user. */
  readonly replyText?: (record: CollectionRecord) => string;
  /** Another name for `replyText`. */
  readonly answerText?: (record: CollectionRecord) => string;
}

/** A collection of awaited records in which built-in agents can ask the user. */
export interface UserRequestSupport {
  readonly create: (
    userRequest: UserRequest,
  ) => Readonly<Record<string, unknown>>;
  readonly read: (record: CollectionRecord) => UserRequest;
  readonly reply: (
    record: CollectionRecord,
    reply: UserReply,
  ) => Readonly<Record<string, unknown>>;
  readonly replyText: (record: CollectionRecord) => string;
}

/** The awaited record collections of a Playbook, also when it writes them by collection name. */
export const awaitedRecordSupports = (
  bundle: Pick<PlaybookBundle, "awaitedRecords"> | null | undefined,
): readonly AwaitedRecordSupport[] => {
  const all = bundle?.awaitedRecords;
  if (!all) return [];
  if (Array.isArray(all)) return all;
  return Object.entries(all).map(([collection, support]) => ({
    ...support,
    collection: support.collection ?? collection,
  }));
};

/** One awaited record collection of a Playbook, by its name. */
export const awaitedRecordOf = (
  bundle: Pick<PlaybookBundle, "awaitedRecords"> | null | undefined,
  collection: string,
): AwaitedRecordSupport | undefined =>
  awaitedRecordSupports(bundle).find((one) => one.collection === collection);

/** Whether a record of this collection is settled. */
export const isAwaitedRecordSettled = (
  support: AwaitedRecordSupport,
  record: CollectionRecord,
): boolean => {
  const check = support.isSettled ?? support.settled;
  if (!check) {
    throw new Error(
      `The Playbook does not say when a record of "${support.collection ?? record.collection}" is settled.`,
    );
  }
  return check(record);
};

/** How an agent asks and how a reply is saved, if the collection supports it. */
export const userRequestSupportOf = (
  support: AwaitedRecordSupport | undefined,
): UserRequestSupport | undefined => {
  const create = support?.create;
  const read = support?.read;
  const reply = support?.reply ?? support?.answer;
  const replyText = support?.replyText ?? support?.answerText;
  return create && read && reply && replyText
    ? { create, read, reply, replyText }
    : undefined;
};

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
  readonly validators?: readonly PlaybookValidator[];
  /** What agents can do in one call in an initiative that uses this Playbook. */
  readonly operations?: readonly Operation[];
  /** The roles that agents can take in an initiative that uses this Playbook. */
  readonly roles?: RoleContribution;
  /** For each collection, when a record is settled, what an agent asks, and how a reply is saved. */
  readonly awaitedRecords?:
    | readonly AwaitedRecordSupport[]
    | Readonly<Record<string, AwaitedRecordSupport>>;
  /** The kinds of signals that it sends, besides those of Core. */
  readonly signalActions?: readonly string[];
  /** Connects records of this Playbook, such as plan steps, to the tasks of agents. */
  readonly taskOrigins?: readonly TaskOriginHandler[];
  /**
   * Runs before Core saves a record, whichever way it is saved. Returns the data to save, or
   * throws an error that explains why the record cannot be saved.
   */
  readonly checkRecordSave?: (
    ctx: RecordSaveContext,
  ) => Readonly<Record<string, unknown>>;
  /**
   * Runs before Core deletes a record, whichever way it is deleted. Throws an error that explains
   * why the record cannot be deleted.
   */
  readonly checkRecordDelete?: (ctx: RecordDeleteContext) => void;
  /**
   * Adds routes of its own. Core passes a router that it mounts below the initiative, at
   * `playbooks/<id>/`, and never the app itself or a path in the workspace.
   */
  readonly registerServerRoutes?: (ctx: unknown) => void | Promise<void>;
}

export interface PhaseEvaluationContext {
  readonly phase: PhaseId;
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly collections?: readonly CollectionSpec[];
}

/** For example `0 of 1`, or only `7` if that is enough. */
const countOf = (n: number, wanted: number): string =>
  n >= wanted ? String(n) : `${n} of ${wanted}`;

export function evaluatePhaseCompletion(
  playbookPhase: PlaybookPhase,
  ctx: PhaseEvaluationContext,
): PhaseCompletionSummary {
  const specById = new Map((ctx.collections ?? []).map((s) => [s.id, s]));

  const { completionCriteria } = playbookPhase;
  const criteria: EvaluatedCriterion[] = completionCriteria.map((c) => {
    const r = c.rule;
    switch (r.kind) {
      case "page-type-progressed": {
        const matching = ctx.pages.filter((p) => p.pageType === r.pageType);
        const progressed = matching.filter((p) => p.body.trim().length > 0);
        const met = progressed.length >= r.minCount;
        return {
          id: c.id,
          label: c.label,
          ...(c.description ? { description: c.description } : {}),
          met,
          detail: countOf(progressed.length, r.minCount),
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
          detail: countOf(scoped.length, r.minCount),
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
          detail: matching === 0 ? "" : `${matching} left`,
        };
      }
      case "collection-field-present": {
        const all = ctx.records[r.collection] ?? [];
        const first = all[0]?.data;
        const fieldVal = first ? first[r.field] : undefined;
        let met = false;
        let detail = "Not there yet";
        if (r.minArrayLength !== undefined) {
          const len = Array.isArray(fieldVal) ? fieldVal.length : 0;
          met = len >= r.minArrayLength;
          detail = countOf(len, r.minArrayLength);
        } else if (r.equals !== undefined) {
          met = fieldVal === r.equals;
          detail = fieldVal !== undefined ? String(fieldVal) : "Not there yet";
        } else {
          met = fieldVal !== undefined && fieldVal !== null && fieldVal !== "";
          detail = met ? String(fieldVal) : "Not there yet";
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
        const sourcePageTypes = r.sourcePageTypes
          ? new Set(r.sourcePageTypes)
          : null;
        const upstreamSlugs = new Set(
          ctx.pages
            .filter(
              (p) =>
                sourcePhases.has(p.phase) ||
                (sourcePageTypes?.has(p.pageType) ?? false),
            )
            .map((p) => p.slug),
        );
        const candidates = ctx.pages.filter(
          (p) =>
            p.phase === ctx.phase &&
            p.body.trim().length > 0 &&
            (!r.targetPageTypes || r.targetPageTypes.includes(p.pageType)),
        );
        if (upstreamSlugs.size === 0) {
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met: false,
            detail: "There is no page to link to yet",
          };
        }
        if (candidates.length === 0) {
          return {
            id: c.id,
            label: c.label,
            ...(c.description ? { description: c.description } : {}),
            met: false,
            detail: "No pages yet",
          };
        }
        const isLinked = (page: Page): boolean => {
          for (const dep of page.dependsOn ?? []) {
            const slug = dep.startsWith("page:") ? dep.slice(5) : dep;
            if (upstreamSlugs.has(slug)) return true;
          }
          for (const m of page.body.matchAll(/\bpage:([a-z0-9][a-z0-9-]*)/gi)) {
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
              ? `${linkedCount} linked`
              : `Not linked yet: ${unlinked.map((p) => p.title).join(", ")}`,
        };
      }
      default:
        return {
          id: c.id,
          label: c.label,
          ...(c.description ? { description: c.description } : {}),
          met: false,
          detail: "This version of Atelier does not know the rule",
        };
    }
  });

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
    Record<string, readonly PageTemplate[]>
  > = {},
): readonly Playbook[] {
  const byId = new Map<string, Playbook>();
  const own = ({ id, templates }: Playbook) =>
    templates.map((t) => ({ ...t, playbook: id }));
  for (const pb of registeredPlaybooks) {
    const extra = extensionTemplatesByPlaybook[pb.id] ?? [];
    byId.set(pb.id, {
      ...pb,
      templates: mergePageTemplates(own(pb), extra),
    });
  }
  for (const ext of extensionPlaybooks) {
    const base = ext.extendsPlaybookId
      ? byId.get(ext.extendsPlaybookId)
      : undefined;
    if (base) {
      byId.set(base.id, {
        ...base,
        templates: mergePageTemplates(base.templates, own(ext)),
      });
      continue;
    }
    const extra = extensionTemplatesByPlaybook[ext.id] ?? [];
    byId.set(ext.id, {
      ...ext,
      templates: mergePageTemplates(own(ext), extra),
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

export function toIterationPage(page: Page): IterationPage {
  return {
    slug: page.slug,
    phase: page.phase,
    pageType: page.pageType,
    title: page.title,
    summary: page.summary,
    body: page.body,
  };
}

/** A Playbook, and then the extensions of that Playbook. */
export const bundlesFor = (
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): readonly PlaybookBundle[] => [
  ...bundles.filter((b) => b.manifest.id === playbookId),
  ...bundles.filter((b) => b.manifest.extendsPlaybookId === playbookId),
];

/** The collections of a Playbook, and of the extensions of that Playbook. */
export const collectionsOf = (
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): readonly CollectionSpec[] =>
  bundlesFor(bundles, playbookId).flatMap((b) => b.collections);

/** The rules of a Playbook and of its extensions, with the id of the one that each is from. */
export const validatorsOf = (
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): readonly OwnedValidator[] =>
  bundlesFor(bundles, playbookId).flatMap(({ manifest, validators = [] }) =>
    validators.map((validate) => ({ playbook: manifest.id, validate })),
  );

/** The roles of Core, of a Playbook, and of the extensions of that Playbook, in this order. */
export function roleCatalogOf(
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): RoleCatalog {
  const own = bundlesFor(bundles, playbookId);
  const catalog = own.reduce(
    (all, { roles }) => extendRoleCatalog(all, roles ?? {}),
    CORE_ROLES,
  );
  return {
    ...catalog,
    roles: catalog.roles.map((role) => {
      const from = own.find((b) => b.roles?.roles?.includes(role));
      return from ? { ...role, playbook: from.manifest.id } : role;
    }),
  };
}

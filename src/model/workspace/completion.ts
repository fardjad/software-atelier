import type { CollectionRecordsMap, CollectionSpec } from "./collections.ts";
import type { Page, PhaseId } from "./initiative.ts";
import type { PageType } from "./templates.ts";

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

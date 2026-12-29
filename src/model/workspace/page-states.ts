import type { AlignmentPolicy } from "./alignment.ts";
import type { CollectionRecord, CollectionRecordsMap } from "./collections.ts";
import type { InitiativeDriftReport } from "./drift.ts";
import type { Iteration, Page, PageState } from "./initiative.ts";
import type { WorkspacePlaybook } from "./playbook.ts";

export interface DerivePageStatesInput {
  readonly pages: readonly Page[];
  readonly drift: InitiativeDriftReport;
  readonly records?: CollectionRecordsMap;
  readonly iterations?: readonly Iteration[];
  readonly playbook?: WorkspacePlaybook;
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

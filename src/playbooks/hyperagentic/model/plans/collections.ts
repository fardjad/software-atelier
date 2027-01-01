import type { CollectionSpec } from "../../../../model/index.ts";
import {
  type BuildReport,
  type ExecutablePlan,
  planSchema,
  reportSchema,
} from "./schemas.ts";

export const PLAN_COLLECTION: CollectionSpec = {
  id: "plan",
  label: "Plan",
  cardinality: "singleton",
  phase: "plan",
  archiveRelevance: "none",
  validate: (data) =>
    planSchema.parse(data) as unknown as Record<string, unknown>,
  // Doing a step does not change what the plan says.
  contentOf: (raw) => {
    const {
      steps,
      archivedSteps: _,
      updatedAt: _at,
      ...rest
    } = raw as unknown as ExecutablePlan;
    return {
      ...rest,
      steps: steps.map(
        ({
          id,
          title,
          description,
          role,
          dependsOn,
          carriesOut,
          acceptance,
        }) => ({
          id,
          title,
          description,
          role,
          dependsOn,
          // Without it, the step keeps the fingerprint that it had before this field existed.
          ...(carriesOut?.length ? { carriesOut } : {}),
          acceptance,
        }),
      ),
    };
  },
  summarize: (raw) => {
    const p = raw as unknown as ExecutablePlan;
    return {
      title: p.title ?? "Plan",
      searchText: [
        p.title,
        p.intent,
        ...(p.constraints ?? []),
        ...(p.invariants ?? []),
        ...(p.steps ?? []).map((s) => `${s.id} ${s.title} ${s.description}`),
      ]
        .filter(Boolean)
        .join("\n"),
      phase: "plan",
    };
  },
};

export const REPORT_COLLECTION: CollectionSpec = {
  id: "report",
  label: "Build Report",
  cardinality: "singleton",
  phase: "plan",
  archiveRelevance: "none",
  validate: (data) =>
    reportSchema.parse(data) as unknown as Record<string, unknown>,
  summarize: (raw) => {
    const r = raw as unknown as BuildReport;
    return {
      title: `Build Report (${r.status ?? "pending"})`,
      searchText: [
        r.summary,
        ...(r.builtItems ?? []),
        ...(r.blockers ?? []),
        ...(r.machineryImprovements ?? []),
      ]
        .filter(Boolean)
        .join("\n"),
      phase: "plan",
    };
  },
};

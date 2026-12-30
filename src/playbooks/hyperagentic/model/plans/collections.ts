import type { CollectionSpec } from "../../../../model/index.ts";
import {
  assessmentSchema,
  measureSchema,
  type PlanAssessment,
  type RecordedMeasure,
} from "./measures.ts";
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

export const MEASURES_COLLECTION: CollectionSpec = {
  id: "measures",
  label: "Measures",
  cardinality: "list",
  phase: "plan",
  archiveRelevance: "none",
  validate: (data) => measureSchema.parse(data),
  summarize: (raw, id) => {
    const { name, target, observed, evidence, status } =
      raw as Partial<RecordedMeasure>;
    return {
      title: name ?? id,
      searchText: [target, observed, evidence].filter(Boolean).join("\n"),
      ...(status ? { sectionTitle: status } : {}),
    };
  },
};

export const ASSESSMENT_COLLECTION: CollectionSpec = {
  id: "assessment",
  label: "Plan Assessment",
  cardinality: "singleton",
  phase: "plan",
  archiveRelevance: "none",
  validate: (data) => assessmentSchema.parse(data),
  summarize: (raw) => {
    const { summary, outcome } = raw as Partial<PlanAssessment>;
    return {
      title: "Plan Assessment",
      searchText: summary ?? "",
      ...(outcome ? { sectionTitle: outcome } : {}),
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

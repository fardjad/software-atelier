import type { CollectionSpec } from "../../model/index.ts";
import { decisionContent } from "./decision-checks.ts";
import {
  assessmentSchema,
  measureSchema,
  type PlanAssessment,
  type RecordedMeasure,
} from "./measures.ts";
import {
  type BuildReport,
  type Chain,
  chainSchema,
  type Decision,
  type Diagram,
  decisionSchema,
  diagramSchema,
  type ExecutablePlan,
  type GlossaryTerm,
  type Grilling,
  glossarySchema,
  grillingSchema,
  planSchema,
  type Question,
  questionSchema,
  reportSchema,
  type Source,
  sourceSchema,
} from "./schemas.ts";

export const HYPERAGENTIC_COLLECTIONS: readonly CollectionSpec[] = [
  {
    id: "decisions",
    label: "Decisions",
    idFrom: "title",
    cardinality: "list",
    phase: "discuss",
    archiveRelevance: "referenced-by-pages",
    validate: (data) =>
      decisionSchema.parse(data) as unknown as Record<string, unknown>,
    contentOf: decisionContent,
    line: (raw) => {
      const { status, title, id } = raw as unknown as Decision;
      return `${status ?? "proposed"}: ${title ?? id}`;
    },
    summarize: (raw) => {
      const d = raw as unknown as Decision;
      return {
        title: `${d.title ?? d.id}${d.status === "replaced" ? " (replaced)" : ""}`,
        searchText: [
          d.title,
          d.topic,
          d.verdict,
          d.rationale,
          d.reversalCost,
          d.status,
        ]
          .filter(Boolean)
          .join("\n"),
        phase: d.linkedPhases?.[0] ?? "discuss",
        dependsOn: d.dependsOn ?? [],
        sectionTitle: d.reversalCost === "one-way" ? "One-way door" : "Cheap",
      };
    },
  },
  {
    id: "chains",
    label: "Chains",
    cardinality: "list",
    phase: "discuss",
    archiveRelevance: "none",
    validate: (data) =>
      chainSchema.parse(data) as unknown as Record<string, unknown>,
    summarize: (raw) => {
      const { problem } = raw as unknown as Chain;
      return {
        title: `Chain of ${problem}`,
        searchText: problem,
        phase: "discuss",
      };
    },
  },
  {
    id: "questions",
    label: "Questions",
    cardinality: "list",
    phase: "discuss",
    archiveRelevance: "none",
    validate: (data) =>
      questionSchema.parse(data) as unknown as Record<string, unknown>,
    summarize: (raw) => {
      const q = raw as unknown as Question;
      return {
        title: q.title ?? q.id,
        searchText: [
          q.title,
          q.prompt,
          ...(q.options ?? []).map((o) => `${o.label} ${o.description ?? ""}`),
          q.answer?.freeText ?? "",
        ]
          .filter(Boolean)
          .join("\n"),
        phase: q.phase ?? "discuss",
        sectionTitle: q.status === "open" ? "Open" : "Answered",
      };
    },
  },
  {
    id: "grillings",
    label: "Grillings",
    cardinality: "list",
    archiveRelevance: "none",
    noReconcile:
      "Only the next round of its grilling, or a new grilling of the page, settles it.",
    validate: (data) =>
      grillingSchema.parse(data) as unknown as Record<string, unknown>,
    summarize: (raw) => {
      const g = raw as unknown as Grilling;
      return {
        title: `Grilling of ${g.title}`,
        searchText: g.rounds.flatMap((r) => [r.summary, ...r.found]).join("\n"),
        phase: g.phase,
        dependsOn: g.dependsOn,
        sectionTitle: g.status,
      };
    },
  },
  {
    id: "glossary",
    label: "Glossary",
    cardinality: "list",
    phase: "model",
    archiveRelevance: "none",
    validate: (data) =>
      glossarySchema.parse(data) as unknown as Record<string, unknown>,
    line: (raw) => {
      const { term, id, area, definition } = raw as unknown as GlossaryTerm;
      return `${term ?? id} (${area}): ${definition}`;
    },
    summarize: (raw) => {
      const g = raw as unknown as GlossaryTerm;
      return {
        title: g.term ?? g.id,
        searchText: [
          g.term,
          g.area,
          g.definition,
          ...(g.aliases ?? []),
          ...(g.invariants ?? []),
        ]
          .filter(Boolean)
          .join("\n"),
        phase: "model",
        sectionTitle: g.area ?? "core",
      };
    },
  },
  {
    id: "diagrams",
    label: "Diagrams",
    cardinality: "list",
    phase: "model",
    archiveRelevance: "referenced-by-pages",
    validate: (data) =>
      diagramSchema.parse(data) as unknown as Record<string, unknown>,
    summarize: (raw) => {
      const diag = raw as unknown as Diagram;
      const nodeText = (diag.svgSpec?.nodes ?? [])
        .map((n) => `${n.label} ${n.subtitle ?? ""}`)
        .join(" ");
      return {
        title: diag.title ?? diag.id,
        searchText: [
          diag.title,
          diag.description,
          nodeText,
          diag.mermaidSource ?? "",
        ]
          .filter(Boolean)
          .join("\n"),
        phase: diag.phase ?? "model",
        sectionTitle: diag.kind,
      };
    },
  },
  {
    id: "sources",
    label: "Sources",
    cardinality: "list",
    phase: "discover",
    archiveRelevance: "none",
    validate: (data) =>
      sourceSchema.parse(data) as unknown as Record<string, unknown>,
    summarize: (raw) => {
      const s = raw as unknown as Source;
      return {
        title: s.title ?? s.id,
        searchText: [s.title, s.content, s.url ?? ""]
          .filter(Boolean)
          .join("\n"),
        phase: "discover",
        sectionTitle: s.kind,
      };
    },
  },
  {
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
  },
  {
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
  },
  {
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
  },
  {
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
  },
];

import type { CollectionSpec } from "../../../../model/index.ts";
import { decisionContent } from "./decision-checks.ts";
import {
  type Decision,
  decisionSchema,
  type Question,
  questionSchema,
} from "./schemas.ts";

export const DECISIONS_COLLECTION: CollectionSpec = {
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
};

export const QUESTIONS_COLLECTION: CollectionSpec = {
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
};

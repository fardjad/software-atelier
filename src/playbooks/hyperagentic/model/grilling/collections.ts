import type { CollectionSpec } from "../../../../model/index.ts";
import { type Grilling, grillingSchema } from "./schemas.ts";

export const GRILLINGS_COLLECTION: CollectionSpec = {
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
};

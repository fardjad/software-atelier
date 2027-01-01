import type { CollectionSpec } from "../../../../model/index.ts";
import { testsSchema } from "./schemas.ts";

export const TESTS_COLLECTION: CollectionSpec = {
  id: "tests",
  label: "Tests",
  cardinality: "singleton",
  phase: "model",
  archiveRelevance: "none",
  validate: (data) => testsSchema.parse(data),
  // Another run of the same tests changes nothing that somebody wrote about them.
  contentOf: (raw) => {
    const { groups, played, gaps } = testsSchema.parse(raw);
    return {
      groups: groups.map(({ tests: _, ...description }) => description),
      played,
      gaps,
    };
  },
  summarize: (raw) => {
    const { groups, gaps } = testsSchema.parse(raw);
    return {
      title: "Tests",
      searchText: [
        ...gaps.map((g) => `${g.title} ${g.risk}`),
        ...groups.map(
          (g) =>
            `${g.title ?? ""} ${g.file} ${g.summary ?? ""} ${g.tests.map((t) => t.name).join("\n")}`,
        ),
      ].join("\n"),
      phase: "model",
    };
  },
};

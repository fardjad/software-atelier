import { expect, test } from "bun:test";
import type { OriginOverview } from "../../model/index.ts";
import { overviewText, relatedOrigins, resultText } from "./origin-overview.ts";

test("the overview of twenty finished steps stays under 4 KB", () => {
  const sources = Array.from({ length: 20 }, (_, i): OriginOverview => {
    const files = Array.from(
      { length: 12 },
      (_, n) => `src/infrastructure/some/long/folder/file-${i}-${n}.ts`,
    );
    return {
      id: `step-with-a-long-name-${i}`,
      title: `Step ${i} with a title that takes a whole line in the browser`,
      status: "done",
      dependsOn: i > 0 ? [`step-with-a-long-name-${i - 1}`] : [],
      result: {
        summary: "s".repeat(700),
        next: "n".repeat(500),
        changes: { files, fileCount: 12, artifacts: [], size: 54_321 },
      },
    };
  });
  const text = overviewText(sources);
  expect(text.split("\n")).toHaveLength(20);
  expect(text.length).toBeLessThan(4000);
  expect(text).toContain("result 1.2 KB | changes 54 KB");
  const last = sources.at(-1) as OriginOverview;
  expect(relatedOrigins(last, sources)).toHaveLength(19);
  expect(resultText(last)).toContain("n".repeat(500));
});

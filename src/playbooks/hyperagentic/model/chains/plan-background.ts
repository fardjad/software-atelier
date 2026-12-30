import {
  type Page,
  pageArtifactId,
  recordArtifactId,
  type TaskOriginHandler,
} from "../../../../model/index.ts";
import type { Decision } from "../decisions/index.ts";
import { planOf } from "../plans/index.ts";
import { discussionsOf, modelsOf } from "./chains.ts";

export const planStepBackground: NonNullable<
  TaskOriginHandler["background"]
> = (stepId, { records, pages }) => {
  const step = planOf(records.plan)?.steps.find((s) => s.id === stepId);
  const named = pages.filter((p) => step?.carriesOut?.includes(p.slug));
  if (named.length === 0) return null;
  const problems = pages.filter(
    (p) =>
      p.pageType === "problem-brief" &&
      (named.includes(p) ||
        [...discussionsOf(p.slug, pages), ...modelsOf(p.slug, pages)].some(
          (page) => named.includes(page),
        )),
  );
  const slugs = new Set(problems.map((p) => p.slug));
  const discussions = problems.flatMap((p) => discussionsOf(p.slug, pages));
  const decisions = (records.decisions ?? [])
    .map((r) => r.data as unknown as Decision)
    .filter(
      (d) => d.status === "accepted" && d.problems?.some((p) => slugs.has(p)),
    );
  const others = [...new Set([...named, ...discussions])].filter(
    (p) => !problems.includes(p),
  );
  const pageLine = ({ slug, title }: Page) =>
    `- "${title}" (${pageArtifactId(slug)})`;
  const parts = [
    ["The problem behind this step:", problems.map(pageLine)],
    [
      "The decisions about it:",
      decisions.map(
        ({ id, title }) =>
          `- "${title}" (${recordArtifactId("decisions", id)})`,
      ),
    ],
    ["Other pages about it:", others.map(pageLine)],
  ] as const;
  return parts
    .filter(([, lines]) => lines.length > 0)
    .map(([label, lines]) => [label, ...lines].join("\n"))
    .join("\n");
};

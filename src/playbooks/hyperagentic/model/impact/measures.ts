import {
  type ArtifactEdge,
  type CollectionRecordsMap,
  type CollectionSpec,
  type Page,
  type PlaybookValidator,
  pageArtifactId,
  type RecordSaveContext,
  recordArtifactId,
  type ValidationIssue,
} from "../../../../model/index.ts";
import { goalText, resultText } from "./results.ts";
import { type Measure, type MeasureResult, measureSchema } from "./schemas.ts";

export const MEASURES = "measures";

export const MEASURES_COLLECTION: CollectionSpec = {
  id: MEASURES,
  label: "Measures",
  cardinality: "list",
  phase: "impact",
  archiveRelevance: "none",
  idFrom: "name",
  validate: (data) => measureSchema.parse(data),
  // A result changes nothing that somebody wrote.
  contentOf: ({ results: _, lastTry: _try, askedBy: _by, ...written }) =>
    written,
  summarize: (raw, id) => {
    const measure = measureSchema.safeParse({ ...raw, id }).data;
    return {
      title: measure?.name ?? id,
      searchText: measure ? measureSearchText(measure) : "",
      phase: "impact",
    };
  },
};

/** What the search finds of a measure, also in an iteration. */
export const measureSearchText = ({
  goal,
  prompt,
  results,
}: Pick<Measure, "goal" | "prompt" | "results">): string =>
  [
    goalText(goal),
    prompt,
    ...results.map((r) => `${resultText(r)} ${r.evidence}`),
  ]
    .filter(Boolean)
    .join("\n");

/** Only such a page shows measures. */
export const isImpactPage = (
  page: Partial<Pick<Page, "phase" | "pageType">>,
): boolean => page.phase === "impact" && page.pageType === "impact";

/** One that somebody broke by hand is left out, and `validate` reports it. */
export const measuresOf = (records: CollectionRecordsMap): readonly Measure[] =>
  (records.measures ?? []).flatMap(
    ({ id, data }) => measureSchema.safeParse({ ...data, id }).data ?? [],
  );

export const measureOf = (
  records: CollectionRecordsMap,
  id: string,
): Measure | undefined => measuresOf(records).find((m) => m.id === id);

/** A page builds on its measures, so a goal that changed makes it drifted. */
export function addMeasureEdges(
  edges: ArtifactEdge[],
  records: CollectionRecordsMap,
): void {
  for (const { id, page } of measuresOf(records)) {
    edges.push({
      from: recordArtifactId(MEASURES, id),
      to: pageArtifactId(page),
      kind: "explicit",
      reason: "The page has this measure",
      isPart: true,
    });
  }
}

const isSame = (a: MeasureResult, b: MeasureResult | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** A measure with the results that only a copy of it has, in the order of their time. */
export function withResultsOf(measure: Measure, copy: Measure): Measure {
  const missing = copy.results.filter(
    (r) => !measure.results.some((own) => isSame(own, r)),
  );
  if (missing.length === 0) return measure;
  const results = [...missing, ...measure.results].sort((a, b) =>
    a.at.localeCompare(b.at),
  );
  return { ...measure, results };
}

/** Whoever chooses another agent for a prompt asks it too, next to whoever wrote the prompt. */
function whoAsks(
  { prompt = "", agent }: Measure,
  before: Measure | undefined,
  actor: RecordSaveContext["actor"],
): NonNullable<Measure["askedBy"]> {
  const own = actor ? [actor] : [];
  if (prompt !== (before?.prompt ?? "")) return own;
  const known = before?.askedBy ?? [];
  return agent === before?.agent ? known : [...known, ...own];
}

/** Results are only added. Atelier says when, by whom, and for which goal. */
export function checkMeasure(
  { input, data, previous, pages, actor }: RecordSaveContext,
  isArchived: () => boolean,
): RecordSaveContext["data"] {
  const measure = data as unknown as Measure;
  const before = previous ? measureSchema.parse(previous.data) : undefined;
  if (!pages.some((p) => p.slug === measure.page && isImpactPage(p))) {
    throw new Error(
      `There is no page "${measure.page}" of the type \`impact\` in the phase Impact. Create it first, and then its measures.`,
    );
  }
  if (!previous && isArchived()) {
    throw new Error(
      `An iteration already has a measure with the id "${measure.id}". Choose another one.`,
    );
  }
  const old = before?.results ?? [];
  const all = input.results === undefined ? old : measure.results;
  if (!old.every((r, i) => isSame(r, all[i]))) {
    throw new Error(
      `Saving the measure "${measure.name}" would change or remove a result. Results are only added. Leave out \`results\` to keep them.`,
    );
  }
  const added = all.slice(old.length).map((r): MeasureResult => {
    if (JSON.stringify(r.goal) !== JSON.stringify(measure.goal)) {
      throw new Error(
        `A new result of "${measure.name}" has to be for its goal: ${goalText(measure.goal)}.`,
      );
    }
    const { by: _claimed, ...result } = r;
    return {
      ...result,
      at: new Date().toISOString(),
      ...(actor ? { by: actor } : {}),
    };
  });
  const { lastTry, askedBy: _claimed, ...rest } = measure;
  const askedBy = whoAsks(measure, before, actor);
  const failed = input.lastTry === undefined ? before?.lastTry : lastTry;
  return {
    ...rest,
    ...(askedBy.length > 0 ? { askedBy } : {}),
    results: [...old, ...added],
    ...(failed && added.length === 0 ? { lastTry: failed } : {}),
  };
}

export const validateMeasures: PlaybookValidator = ({ records, pages }) =>
  (records?.measures ?? []).flatMap(({ id, data }): ValidationIssue[] => {
    const artifactId = recordArtifactId(MEASURES, id);
    const issue = {
      category: "reference" as const,
      ...{ artifactId, location: artifactId },
    };
    const { data: measure } = measureSchema.safeParse({ ...data, id });
    if (!measure) {
      return [
        {
          ...issue,
          severity: "error",
          code: "measure-invalid",
          message: `The measure "${id}" cannot be read, so it does not count for its page.`,
          suggestion:
            "Save it again with `atelier hyperagentic record upsert measures`.",
        },
      ];
    }
    if (pages.some((p) => p.slug === measure.page)) return [];
    return [
      {
        ...issue,
        severity: "warning",
        code: "measure-without-page",
        message: `The measure "${measure.name}" is on the page "${measure.page}", which does not exist.`,
        suggestion: "Correct the slug in `page`, or delete the measure.",
      },
    ];
  });

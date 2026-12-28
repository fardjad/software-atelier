/** Shows agents what others do, in as few words as possible. They ask if they need more. */
import type {
  CheckResult,
  SourceOverview,
  SourceResult,
} from "../model/index.ts";

const MAX_SHOWN_RESULT = 2000;

const CHECK_LABELS = {
  passed: "Passed",
  failed: "Failed",
  "not-run": "Not run",
} satisfies Record<CheckResult["result"], string>;

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
/** The end of a path says more than its start. */
const cutPath = (path: string) =>
  path.length > 32 ? `…${path.slice(-31)}` : path;

function size(characters: number): string {
  return characters < 1000
    ? `${characters} B`
    : `${(characters / 1000).toFixed(characters < 10_000 ? 1 : 0)} KB`;
}

const resultLength = ({ summary = "", next = "" }: SourceResult) =>
  summary.length + next.length;

export function overviewLine(source: SourceOverview): string {
  const { result } = source;
  const touched = [
    ...(result?.changes?.files ?? []),
    ...(result?.changes?.artifacts ?? []),
  ];
  const total = result?.changes
    ? result.changes.fileCount + result.changes.artifacts.length
    : 0;
  const more = total > 2 ? ` +${total - 2}` : "";
  return [
    `${source.status} ${source.id}: ${cut(source.title, 50)}`,
    ...(touched.length > 0
      ? [touched.slice(0, 2).map(cutPath).join(", ") + more]
      : []),
    ...(result && resultLength(result) > 0
      ? [`result ${size(resultLength(result))}`]
      : []),
    ...(result?.changes?.size ? [`changes ${size(result.changes.size)}`] : []),
  ].join(" | ");
}

export function overviewText(sources: readonly SourceOverview[]): string {
  return sources.map(overviewLine).join("\n");
}

export function resultText(source: SourceOverview): string {
  const { result } = source;
  if (!result) return `${overviewLine(source)}\nIt has no result yet.`;
  const { changes } = result;
  const names = [...(changes?.files ?? []), ...(changes?.artifacts ?? [])];
  const hidden = changes ? changes.fileCount - changes.files.length : 0;
  return [
    `${source.status} ${source.id}: ${source.title}`,
    ...(result.summary ? [cut(result.summary, MAX_SHOWN_RESULT)] : []),
    ...(result.about?.length
      ? [`To do again: ${result.about.join(", ")}`]
      : []),
    ...(result.checks ?? []).map(
      ({ check, result, note }) =>
        `${CHECK_LABELS[result]}: ${check}${note ? ` (${note})` : ""}`,
    ),
    ...(result.next ? [`For the next agent: ${result.next}`] : []),
    ...(changes
      ? [
          names.length > 0
            ? `Changed while it ran: ${names.join(", ")}${hidden > 0 ? ` and ${hidden} more files` : ""}`
            : "No file, page, or record changed while it ran.",
        ]
      : ["Atelier could not detect what changed."]),
  ].join("\n");
}

/** Everything that this source needs, directly or through others. */
export function allDependencies(
  source: SourceOverview,
  sources: readonly SourceOverview[],
): ReadonlySet<string> {
  const found = new Set<string>();
  const visit = (ids: readonly string[]) => {
    for (const id of ids) {
      if (found.has(id)) continue;
      found.add(id);
      visit(sources.find((s) => s.id === id)?.dependsOn ?? []);
    }
  };
  visit(source.dependsOn);
  return found;
}

/** What a source needs, what needs it, and what runs now. */
export function relatedSources(
  source: SourceOverview,
  sources: readonly SourceOverview[],
): readonly SourceOverview[] {
  const needed = allDependencies(source, sources);
  return sources.filter(
    (s) =>
      s.id !== source.id &&
      (needed.has(s.id) ||
        s.dependsOn.includes(source.id) ||
        s.status === "running"),
  );
}

/**
 * What an agent gets with its task: the results it builds on, and one line for each other related
 * source. Undefined if nothing it depends on has a result.
 */
export function contextText(
  source: SourceOverview,
  sources: readonly SourceOverview[],
): string | undefined {
  const direct = sources.filter(
    (s) => source.dependsOn.includes(s.id) && s.result,
  );
  if (direct.length === 0) return undefined;
  const others = relatedSources(source, sources).filter(
    (s) => !direct.includes(s),
  );
  return [
    ...direct.map(resultText),
    ...(others.length > 0 ? [`Also related:\n${overviewText(others)}`] : []),
    "Open more with `atelier result list`, `atelier result get <id>`, and `atelier result get <id> --changes [--file <name>]`.",
  ].join("\n\n");
}

export function findSource(
  sources: readonly SourceOverview[],
  id: string,
): SourceOverview {
  const found = sources.find((s) => s.id === id);
  if (found) return found;
  throw new Error(
    `There is no step "${id}". List them with: atelier result list`,
  );
}

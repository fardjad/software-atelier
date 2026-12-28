/**
 * Text for a model to read. It is shorter than JSON, and keeps what an agent needs for its next
 * call: ids, revisions, and whether something is drifted.
 */
import type {
  CollectionRecord,
  CollectionSpec,
  OperationResult,
  Page,
  SearchHit,
} from "../model/index.ts";
import type { CompactOutline } from "./atelier-service.ts";

export interface TextLimit {
  readonly lines: number;
  readonly bytes: number;
}

export const TEXT_LIMIT: TextLimit = { lines: 350, bytes: 10 * 1024 };

/** The upstreams that changed, for each artifact that is drifted. */
export type Drifted = ReadonlyMap<string, readonly string[]>;

/** For a value that has to stay on its line. */
export const oneLine = (text: unknown): string =>
  String(text ?? "")
    .replaceAll(/\s+/g, " ")
    .trim();

/** A value of one artifact, which an agent may have to send back exactly. */
const exact = (text: string): string =>
  /[\r\n\u2028\u2029]/.test(text) || text !== text.trim()
    ? JSON.stringify(text)
    : text;

const sizeOf = (text: string) => ({
  lines: text.split("\n").length,
  bytes: Buffer.byteLength(text) + 1,
});

export interface List {
  /** One or a few lines for each. */
  readonly entries: readonly string[];
  /** What the entries are, such as `Records in decisions`. */
  readonly what: string;
  /** Said instead if there are none. */
  readonly empty: string;
  /** The number of the first one to show, from 1. */
  readonly from?: number | undefined;
  /** At most this many. */
  readonly count?: number | undefined;
  /** How to ask for the next ones, or for only some. */
  readonly more: (next: number) => string;
  /** Lines before the entries, and after all of them. */
  readonly head?: readonly string[];
  readonly tail?: readonly string[];
}

/** As many entries as fit within the limit, and at least one. */
export function listText(
  { entries, what, empty, from = 1, count, more, head = [], tail = [] }: List,
  limit: TextLimit = TEXT_LIMIT,
): string {
  const total = entries.length;
  if (total === 0) return [...head, empty, ...tail].join("\n");
  if (from > total) {
    return [
      ...head,
      `${what} (${total}): there is none with number ${from}.`,
      ...tail,
    ].join("\n");
  }
  const part = (to: number) =>
    `${what} (${total}). Here are number ${from} to ${to}:`;
  // The longest lines that can stand around the entries.
  const fixed = sizeOf([...head, part(total), more(total), ...tail].join("\n"));
  let { lines, bytes } = fixed;
  const shown: string[] = [];
  for (const entry of entries.slice(from - 1, count && from - 1 + count)) {
    const size = sizeOf(entry);
    lines += size.lines;
    bytes += size.bytes;
    if (shown.length > 0 && (lines > limit.lines || bytes > limit.bytes)) break;
    shown.push(entry);
  }
  const to = from + shown.length - 1;
  return [
    ...head,
    from === 1 && to === total ? `${what} (${total}):` : part(to),
    ...shown,
    ...(to < total ? [more(to + 1)] : []),
    ...tail,
  ].join("\n");
}

// --- Records ---

/** What a record is, in one line. */
export function recordLine(
  { id, data }: CollectionRecord,
  spec: CollectionSpec | undefined,
): string {
  if (spec?.line) return oneLine(spec.line(data));
  const summary = spec?.summarize(data, id);
  const title = oneLine(summary?.title ?? data.title ?? data.name);
  return summary?.sectionTitle
    ? `${title} (${oneLine(summary.sectionTitle)})`
    : title || "(no title)";
}

const stringsIn = (value: unknown): readonly string[] => {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.values(value).flatMap(stringsIn);
};

/** Whether the id or any text of a record contains this, whatever the case. */
export function recordContains(
  record: CollectionRecord,
  text: string,
): boolean {
  const wanted = text.toLowerCase();
  return [record.id, ...stringsIn(record.data)].some((value) =>
    value.toLowerCase().includes(wanted),
  );
}

export function recordsText({
  collection,
  records,
  total,
  match,
  from,
  drifted,
}: {
  readonly collection: string;
  /** Those that contain `match`, or all. */
  readonly records: readonly {
    readonly id: string;
    readonly revision: string;
    readonly line: string;
  }[];
  /** How many the collection has. */
  readonly total: number;
  readonly match?: string | undefined;
  readonly from?: number | undefined;
  readonly drifted: Drifted;
}): string {
  const part = match ? ` that contain ${JSON.stringify(match)}` : "";
  return listText({
    entries: records.map(({ id, revision, line }) =>
      [id, revision, ...(drifted.has(id) ? ["drifted"] : []), line].join("  "),
    ),
    what: `Records in ${collection}${part}, each with its id and revision`,
    empty: match
      ? `No record in ${collection} contains ${JSON.stringify(match)}. Records in it: ${total}.`
      : `There are no records in ${collection}.`,
    from,
    more: (next) =>
      `For the next ones, pass from: ${next}. For only some, pass match with a word.`,
  });
}

// --- Search ---

/** A hit with the id that reads it, if it is a page or a record. */
export type FoundHit = Omit<SearchHit, "id" | "score" | "groupKey"> & {
  readonly id?: string;
};

export interface SearchedHit extends FoundHit {
  /** Of the comment, which no other hit needs. */
  readonly commentId?: string;
  /** Of a record. */
  readonly line?: string;
}

/** Where it is. Only what nothing can read by its place has its text on the line too. */
export function hitLine(hit: SearchedHit): string {
  const title = [
    oneLine(hit.title.replace(/^Iteration #\d+ · /, "")),
    ...(hit.sectionTitle ? [oneLine(hit.sectionTitle)] : []),
  ].join(" > ");
  if (hit.kind === "record" && hit.id) {
    return `${hit.id}  ${hit.line ?? title}`;
  }
  if (hit.kind === "page" && hit.id) return `${hit.id}  ${title}`;
  if (hit.kind === "docs") return `${hit.path}  ${title}`;
  if (hit.kind === "comment") {
    const on = hit.pageSlug ? `page:${hit.pageSlug}` : oneLine(hit.title);
    return `comment ${hit.commentId} on ${on}, ${oneLine(hit.sectionTitle)}: ${oneLine(hit.snippet)}`;
  }
  // A page of an iteration has a place in its file.
  const readable = hit.kind === "iteration" && hit.pageSlug;
  return `${hit.path}  ${title}${readable ? "" : `: ${oneLine(hit.snippet)}`}`;
}

export function searchText(
  query: string,
  /** Everything that was found. */
  hits: readonly SearchedHit[],
  { from, count }: { readonly from?: number; readonly count: number },
): string {
  return listText({
    entries: hits.map(hitLine),
    what: `Places for ${JSON.stringify(query)}`,
    empty: `Nothing found for ${JSON.stringify(query)}.`,
    from,
    count,
    more: (next) =>
      `For the next ones, pass from: ${next}. For fewer, pass collection or page, or more words.`,
  });
}

// --- Outline ---

export function outlineText(
  { initiative, pages, collections, drift, iterations }: CompactOutline,
  drifted: Drifted,
  {
    phase,
    from,
  }: { readonly phase?: string | undefined; readonly from?: number },
): string {
  const listed = phase ? pages.filter((p) => p.phase === phase) : pages;
  const counts = Object.entries(collections).map(([name, n]) => `${name} ${n}`);
  return listText({
    head: [
      `${oneLine(initiative.title)} (${initiative.id}), Playbook ${initiative.playbookId}`,
      `Goal: ${oneLine(initiative.goal)}`,
      `Phases: ${initiative.enabledPhases.join(", ")}`,
      "",
    ],
    entries: listed.map((p) => {
      const id = `page:${p.slug}`;
      const marks = [p.phase, p.pageType, p.state];
      if (drifted.has(id)) marks.push("drifted");
      const summary = oneLine(p.summary);
      return `${id}  [${marks.join(", ")}]  ${oneLine(p.title) || "(no title)"}${summary ? `: ${summary}` : ""}`;
    }),
    what: phase ? `Pages in the phase ${phase}` : "Pages",
    empty: phase
      ? `There are no pages in the phase ${phase}.`
      : "There are no pages yet.",
    from,
    more: (next) =>
      `For the next ones, pass from: ${next}. For only one phase, pass phase.`,
    tail: [
      "",
      `Records: ${counts.join(", ") || "none"}`,
      `Drifted: ${drift.driftedCount}${drifted.size > 0 ? ` (${[...drifted.keys()].slice(0, 20).join(", ")}${drifted.size > 20 ? ", and more" : ""})` : ""}. Up to date: ${drift.upToDateCount}.`,
      `Iterations: ${iterations}`,
    ],
  });
}

// --- One page or record ---

export type ReadArtifact = {
  readonly id: string;
  readonly revision: string;
} & (Page | { readonly record: CollectionRecord });

const driftLine = (id: string, drifted: Drifted): readonly string[] => {
  const because = drifted.get(id);
  return because
    ? [`drifted: yes, these changed: ${because.join(", ") || "unknown"}`]
    : [];
};

/** All of a page or record, because an agent edits it. */
export function artifactText(found: ReadArtifact, drifted: Drifted): string {
  const top = [
    `=== ${found.id} ===`,
    `revision: ${found.revision}`,
    ...driftLine(found.id, drifted),
  ];
  // As JSON, because it is changed and sent back as JSON.
  if ("record" in found) {
    return [...top, JSON.stringify(found.record.data, null, 1)].join("\n");
  }
  const { title, summary, guidance, parentSlug, dependsOn, body } = found;
  return [
    ...top,
    `title: ${exact(title)}`,
    `phase: ${found.phase}`,
    `pageType: ${found.pageType}`,
    `order: ${found.order}`,
    ...(parentSlug ? [`parentSlug: ${parentSlug}`] : []),
    ...(dependsOn?.length ? [`dependsOn: ${dependsOn.join(", ")}`] : []),
    `summary: ${exact(summary)}`,
    ...(guidance ? [`guidance: ${exact(guidance)}`] : []),
    body ? `body:\n${body}` : "body: empty",
  ].join("\n");
}

// --- Operations ---

const isSaved = (
  value: unknown,
): value is { readonly id: string; readonly revision: string } => {
  const { id, revision, ...rest } = (value ?? {}) as Record<string, unknown>;
  return (
    typeof id === "string" &&
    typeof revision === "string" &&
    Object.keys(rest).length === 0
  );
};

const valueText = (value: unknown): string =>
  typeof value === "string" ? exact(value) : JSON.stringify(value);

/** What an operation did. It leaves out `checked`, which repeats what was sent. */
export function operationText({ conflicts, data }: OperationResult): string {
  if (conflicts.length > 0) {
    return [
      "Nothing was changed.",
      ...conflicts.map(
        ({ on, reason, currentRevision }) =>
          `- ${on}: ${reason}${currentRevision ? ` The current revision is ${currentRevision}.` : ""}`,
      ),
    ].join("\n");
  }
  const lines = Object.entries(data ?? {}).map(([name, value]) => {
    if (!Array.isArray(value)) return `${name}: ${valueText(value)}`;
    if (value.length === 0) return `${name}: none`;
    return [
      `${name}:`,
      ...value.map((item) =>
        isSaved(item)
          ? `- ${item.id}  revision ${item.revision}`
          : `- ${valueText(item)}`,
      ),
    ].join("\n");
  });
  return lines.join("\n") || "Done.";
}

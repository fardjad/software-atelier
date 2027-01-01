import {
  type CollectionRecord,
  type CollectionRecordsMap,
  type Comment,
  escapeRegExp,
} from "../../../../model/index.ts";
import type { Decision } from "../decisions/index.ts";
import type { ExecutablePlan } from "../plans/index.ts";

/** Something that says the id of a record, in a link or in its text. */
interface Source {
  readonly name: string;
  readonly text: string;
  /** Set for a decision or a question, which can be deleted itself. */
  readonly record?: CollectionRecord;
}

/** All texts in some data, without the names of its fields. */
export const textIn = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  return Object.values(value).map(textIn).join("\n");
};

/** What can point to a decision or a question besides pages. A chain only names pages. */
export function sourcesIn(
  records: CollectionRecordsMap,
  comments: readonly Comment[],
): readonly Source[] {
  return [
    ...Object.entries(records).flatMap(([collection, list]) =>
      collection === "chains"
        ? []
        : list.flatMap((record) => sourcesOf(collection, record)),
    ),
    ...comments.map((c) => ({ name: "A comment", text: textIn(c) })),
  ];
}

function sourcesOf(
  collection: string,
  record: CollectionRecord,
): readonly Source[] {
  const { title = record.id } = record.data as { readonly title?: string };
  if (collection === "plan") {
    const { steps, archivedSteps, ...plan } =
      record.data as unknown as ExecutablePlan;
    return [
      { name: "The plan", text: textIn(plan) },
      ...[...steps, ...(archivedSteps ?? [])].map((step) => ({
        name: `The step "${step.title}"`,
        text: textIn(step),
      })),
    ];
  }
  if (collection === "decisions") {
    const decision = record.data as unknown as Decision;
    const { replacement, ...rest } = decision;
    // The older one goes back to how it was if what replaced it is gone.
    const { by: _, ...why } = replacement ?? {};
    return [
      {
        name: `The decision "${title}"`,
        text: textIn([{ ...rest, id: "" }, why]),
        record,
      },
    ];
  }
  const isQuestion = collection === "questions";
  return [
    {
      name: isQuestion ? `The question "${title}"` : `"${title}"`,
      text: textIn({ ...record.data, id: "" }),
      ...(isQuestion ? { record } : {}),
    },
  ];
}

/**
 * For each of these records, what still points to it. Those without an entry can be deleted,
 * because only others that go too point to them.
 */
export function stillPointedTo(
  going: readonly CollectionRecord[],
  sources: readonly Source[],
): ReadonlyMap<CollectionRecord, string> {
  const found = new Map<CollectionRecord, string>();
  const patterns = new Map(
    going.map((r) => [
      r,
      new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(r.id)}(?![A-Za-z0-9_-])`),
    ]),
  );
  const isSame = (a: CollectionRecord | undefined, b: CollectionRecord) =>
    a?.id === b.id && a.collection === b.collection;
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    const staying = sources.filter(
      ({ record }) => !record || !going.includes(record) || found.has(record),
    );
    for (const [record, pattern] of patterns) {
      if (found.has(record)) continue;
      const source = staying.find(
        (s) => !isSame(s.record, record) && pattern.test(s.text),
      );
      if (source) found.set(record, source.name);
    }
  }
  return found;
}

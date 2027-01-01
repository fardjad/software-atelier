/** Says what a change was, for the list of who changed what. */
import type {
  CollectionRecord,
  CollectionSpec,
  Page,
} from "../../model/index.ts";

type Title = Pick<Page, "title">;

export const pageHappened = (page: Title, before: Title | undefined): string =>
  `${before ? "Changed" : "Created"} the page "${page.title}"`;

export const pageDeleted = ({ title }: Title): string =>
  `Deleted the page "${title}"`;

/** For example `Changed "Keep the queue" in Notes`. */
export function recordHappened(
  spec: CollectionSpec | undefined,
  after: CollectionRecord,
  before: CollectionRecord | null | undefined,
): string {
  const what =
    spec?.whatHappened?.(after.data, before?.data ?? null) ??
    (before ? "Changed" : "Created");
  return `${what} ${nameOf(spec, after)}`;
}

export const recordDeleted = (
  spec: CollectionSpec | undefined,
  record: CollectionRecord,
): string => `Deleted ${nameOf(spec, record)}`;

const nameOf = (
  spec: CollectionSpec | undefined,
  { data, id, collection }: CollectionRecord,
): string =>
  spec
    ? `"${spec.summarize(data, id).title}" in ${spec.label}`
    : `"${id}" in ${collection}`;

import type { Authored } from "../access/index.ts";
import type { PhaseId } from "./initiative.ts";

export interface CollectionRecordSummary {
  readonly title: string;
  readonly searchText: string;
  readonly phase?: PhaseId;
  readonly dependsOn?: readonly string[];
  readonly sectionTitle?: string;
}

export interface CollectionRecord<
  T extends Readonly<Record<string, unknown>> = Readonly<
    Record<string, unknown>
  >,
> extends Authored {
  readonly id: string;
  readonly collection: string;
  readonly data: T;
  readonly updatedAt: string;
  /** Derived on read and never persisted. Pass back as `ifRevision` to detect concurrent edits. */
  readonly revision?: string;
}

export type CollectionArchiveRelevance = "referenced-by-pages" | "all" | "none";

export interface CollectionSpec<
  T extends Readonly<Record<string, unknown>> = Readonly<
    Record<string, unknown>
  >,
> {
  readonly id: string;
  readonly label: string;
  readonly cardinality: "list" | "singleton";
  readonly phase?: PhaseId;
  readonly validate: (data: unknown) => T;
  readonly summarize: (record: T, id: string) => CollectionRecordSummary;
  readonly archiveRelevance?: CollectionArchiveRelevance;
  /**
   * One line that says what a record is, for the lists that an agent reads. Its id and revision
   * are added. The default is the title and the section of `summarize`.
   */
  readonly line?: (record: T) => string;
  /**
   * What somebody did who saved a record, for the list of changes, such as "Accepted". Without it,
   * they created or changed it. `before` is null for a new record.
   */
  readonly whatHappened?: (after: T, before: T | null) => string | undefined;
  /** The field that a new record without an id gets its id from, such as its title. */
  readonly idFrom?: string;
  /**
   * The part of a record that other artifacts build on. They drift only if it changes. The
   * default is the whole record.
   */
  readonly contentOf?: (record: T) => Readonly<Record<string, unknown>>;
  /**
   * Set it if confirming a drifted record cannot settle it, and say what does. Reconcile then
   * leaves the records of this collection out. An operation can still reconcile them with
   * `ctx.reconcile`.
   */
  readonly noReconcile?: string;
}

export type CollectionRecordsMap = Readonly<
  Record<string, readonly CollectionRecord[]>
>;

export function recordArtifactId(collection: string, id: string): string {
  return `record:${collection}:${id}`;
}

/** The collection of a record from its artifact id. Null for a page. */
export const collectionOfArtifact = (id: string): string | null =>
  /^record:([^:]+):/.exec(id)?.[1] ?? null;

/** The element id a view gives to a record, so that a link can scroll to it. */
export function recordAnchor(id: string): string {
  return `record-${id}`;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface PageTextRef {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly dependsOn?: readonly string[];
}

/**
 * Generic relevance filter: returns records whose ID is referenced in any page's
 * title/summary/body (exact token boundary), or linked via dependsOn.
 */
export function selectRelevantCollectionRecords(
  records: readonly CollectionRecord[],
  pages: readonly PageTextRef[],
  summarize?: (
    data: Readonly<Record<string, unknown>>,
    id: string,
  ) => CollectionRecordSummary,
): readonly CollectionRecord[] {
  if (records.length === 0 || pages.length === 0) return [];
  const pageSlugs = new Set(pages.map((p) => p.slug));
  const pageDeps = new Set<string>();
  const combinedText = pages
    .map((p) => {
      for (const dep of p.dependsOn ?? []) {
        pageDeps.add(dep);
      }
      return `${p.title}\n${p.summary}\n${p.body}`;
    })
    .join("\n");

  return records.filter((rec) => {
    const artId = recordArtifactId(rec.collection, rec.id);
    if (
      pageDeps.has(rec.id) ||
      pageDeps.has(artId) ||
      pageDeps.has(`${rec.collection}:${rec.id}`)
    ) {
      return true;
    }
    const deps =
      summarize?.(rec.data, rec.id).dependsOn ??
      (Array.isArray(rec.data.dependsOn)
        ? (rec.data.dependsOn as readonly unknown[]).filter(
            (d): d is string => typeof d === "string",
          )
        : []);
    if (
      deps.some(
        (dep) =>
          pageSlugs.has(dep) ||
          (dep.startsWith("page:") && pageSlugs.has(dep.slice(5))),
      )
    ) {
      return true;
    }
    const idRe = new RegExp(
      `(?<![A-Za-z0-9_-])${escapeRegExp(rec.id)}(?![A-Za-z0-9_-])`,
    );
    return idRe.test(combinedText);
  });
}

export interface RecordRef {
  readonly collection: string;
  readonly id: string;
}

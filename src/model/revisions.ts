import type { CollectionRecord } from "./collections.ts";
import { fingerprintText } from "./dependencies.ts";
import type { PageDocument } from "./workspace.ts";

/** Content revision of a page. Ignores `updatedAt`, so a no-op save keeps the revision. */
export function computePageRevision(page: PageDocument): string {
  return fingerprintText(
    JSON.stringify([
      page.slug,
      page.phase,
      page.docType,
      page.order,
      page.parentSlug ?? null,
      page.dependsOn ?? [],
      page.title,
      page.summary,
      page.guidance ?? null,
      page.body.trim(),
    ]),
  );
}

/** Content revision of a collection record, including its Playbook-owned data. */
export function computeRecordRevision(record: CollectionRecord): string {
  return fingerprintText(JSON.stringify([record.id, record.data]));
}

/** Raised when a write is based on a revision that is no longer the stored one. */
export class RevisionConflictError extends Error {
  readonly artifact: string;
  readonly expectedRevision: string;
  readonly currentRevision: string | null;

  constructor(
    artifact: string,
    expectedRevision: string,
    currentRevision: string | null,
  ) {
    super(
      currentRevision === null
        ? `${artifact} no longer exists (expected revision ${expectedRevision}). Nothing was saved.`
        : `${artifact} changed since revision ${expectedRevision} (now ${currentRevision}). Nothing was saved. Read it again, merge your change, and retry.`,
    );
    this.name = "RevisionConflictError";
    this.artifact = artifact;
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
  }
}

export function assertRevision(
  artifact: string,
  expectedRevision: string | undefined,
  currentRevision: string | null,
): void {
  if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
    throw new RevisionConflictError(
      artifact,
      expectedRevision,
      currentRevision,
    );
  }
}

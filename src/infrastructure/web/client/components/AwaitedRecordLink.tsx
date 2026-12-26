import type { RecordRef } from "../../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";
import { listRegisteredSidebarViews } from "../block-registry.ts";

/** The element id a view gives to a record, so that a link can scroll to it. */
export function recordAnchor(id: string): string {
  return `record-${id}`;
}

/** Links to the record that some work waits for, such as an open question. */
export function AwaitedRecordLink({
  snapshot,
  waitsFor,
  onOpen,
}: {
  readonly snapshot: ClientSnapshot;
  readonly waitsFor: RecordRef;
  readonly onOpen: ((viewId: string, anchor: string) => void) | undefined;
}) {
  const view = listRegisteredSidebarViews().find(
    (v) => v.collection === waitsFor.collection,
  );
  const record = snapshot.records[waitsFor.collection]?.find(
    (r) => r.id === waitsFor.id,
  );
  const title =
    typeof record?.data.title === "string" ? record.data.title : waitsFor.id;
  if (!view || !record || !onOpen) return <span>Waits for: {title}</span>;
  return (
    <button
      type="button"
      data-atelier-component="awaited-record-link"
      onClick={() => onOpen(view.id, recordAnchor(waitsFor.id))}
      className="text-left font-semibold underline"
      style={{ color: "var(--accent-text)" }}
    >
      Waits for: {title}
    </button>
  );
}

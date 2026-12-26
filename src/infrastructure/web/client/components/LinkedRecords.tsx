import {
  isRecordedLink,
  pageArtifactId,
  recordArtifactId,
} from "../../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";
import { listRegisteredSidebarViews } from "../block-registry.ts";
import { recordAnchor } from "./AwaitedRecordLink.tsx";

/** Lists the records a page is linked to, such as decisions, and opens them. */
export function LinkedRecords({
  slug,
  snapshot,
  onOpenView,
}: {
  readonly slug: string;
  readonly snapshot: ClientSnapshot;
  readonly onOpenView: (viewId: string, anchor: string) => void;
}) {
  const linked = new Set(
    snapshot.drift.edges
      .filter((e) => e.to === pageArtifactId(slug) && isRecordedLink(e))
      .map((e) => e.from),
  );
  const items = listRegisteredSidebarViews().flatMap((view) =>
    view.collection
      ? (snapshot.records[view.collection] ?? [])
          .filter((r) => linked.has(recordArtifactId(r.collection, r.id)))
          .map((record) => ({ view, record }))
      : [],
  );
  if (items.length === 0) return null;
  return (
    <details
      data-atelier-component="linked-records"
      className="at-border-subtle mb-4 border px-3 py-2 text-xs"
    >
      <summary className="at-text-support cursor-pointer font-medium select-none">
        Linked records ({items.length})
      </summary>
      <ul className="mt-2 space-y-1">
        {items.map(({ view, record }) => (
          <li key={`${view.id}:${record.id}`}>
            <span className="at-text-muted">{view.label}: </span>
            <button
              type="button"
              onClick={() => onOpenView(view.id, recordAnchor(record.id))}
              className="text-left underline"
              style={{ color: "var(--accent-text)" }}
            >
              {typeof record.data.title === "string"
                ? record.data.title
                : record.id}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

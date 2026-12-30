import type { BlockRenderProps } from "../../../../../client.ts";

export function CollectionLinkStrip({
  label,
  collection,
  viewId,
  snapshot,
  onNavigateView,
}: {
  readonly label: string;
  readonly collection: string;
  readonly viewId: string;
  readonly snapshot: BlockRenderProps["snapshot"];
  readonly onNavigateView?: BlockRenderProps["onNavigateView"];
}) {
  const count = snapshot.records[collection]?.length ?? 0;
  return (
    <div className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-xs">
      <span className="at-text-support">
        <strong style={{ color: "var(--text-default)" }}>{label}</strong> ·{" "}
        {count}
      </span>
      <button
        type="button"
        onClick={() => onNavigateView?.(viewId)}
        className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
      >
        Open {label}
      </button>
    </div>
  );
}

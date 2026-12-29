/** Changes a whole list of checkboxes at once. */
export function BulkButtons({
  of,
  onAll,
  onNone,
  onInvert,
}: {
  /** What the list has, such as "skills". */
  readonly of: string;
  readonly onAll: () => void;
  readonly onNone: () => void;
  readonly onInvert: () => void;
}) {
  return (
    <span
      className="flex gap-3 text-xs"
      data-atelier-component="agent-bulk-buttons"
    >
      {(
        [
          ["All", onAll],
          ["None", onNone],
          ["Invert", onInvert],
        ] as const
      ).map(([label, onClick]) => (
        <button
          key={label}
          type="button"
          aria-label={`${label}: ${of}`}
          className="underline"
          onClick={onClick}
        >
          {label}
        </button>
      ))}
    </span>
  );
}

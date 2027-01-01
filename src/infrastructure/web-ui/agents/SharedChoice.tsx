/** Who can send work to an agent that somebody runs. */
export function SharedChoice({
  value,
  onChange,
}: {
  readonly value: boolean;
  readonly onChange: (shared: boolean) => void;
}) {
  return (
    <fieldset className="space-y-1" data-atelier-component="shared-choice">
      <legend className="mb-1 text-sm">Who can send it work</legend>
      <label className="flex items-start gap-2">
        <input
          type="radio"
          className="mt-1"
          checked={!value}
          onChange={() => onChange(false)}
        />
        <span>
          Only you <span className="at-text-support">(private)</span>
        </span>
      </label>
      <label className="flex items-start gap-2">
        <input
          type="radio"
          className="mt-1"
          checked={value}
          onChange={() => onChange(true)}
        />
        <span>
          Everybody who may send work{" "}
          <span className="at-text-support">(shared)</span>
        </span>
      </label>
      {value && (
        <p className="text-xs" style={{ color: "var(--warn-text)" }}>
          It then runs the work of others with your files, your tools, and your
          key. Share it only with people whom you trust with them.
        </p>
      )}
    </fieldset>
  );
}

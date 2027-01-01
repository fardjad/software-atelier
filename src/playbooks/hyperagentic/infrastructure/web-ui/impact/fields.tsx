import { type ReactNode, useId } from "react";

export const INPUT = "at-input w-full px-2 py-1.5 text-sm";

/** A label with its field, and a hint that a screen reader reads with it. */
export function Field({
  label,
  hint,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly children: (ids: {
    readonly id: string;
    readonly "aria-describedby"?: string;
  }) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="min-w-0 space-y-1">
      <label htmlFor={id} className="block text-xs font-semibold">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="at-text-muted text-[11px]">
          {hint}
        </p>
      )}
      {children({ id, ...(hint ? { "aria-describedby": hintId } : {}) })}
    </div>
  );
}

/** One of two answers, as radio buttons. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: Readonly<Record<T, string>>;
  readonly value: T | "";
  readonly onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="text-xs">
      <legend className="mb-1 font-semibold">{label}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {(Object.keys(options) as T[]).map((option) => (
          <label key={option} className="inline-flex items-center gap-1.5">
            <input
              type="radio"
              name={name}
              required
              checked={value === option}
              onChange={() => onChange(option)}
            />
            {options[option]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function FormButtons({
  save,
  busy,
  onCancel,
}: {
  readonly save: string;
  readonly busy: boolean;
  readonly onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="submit"
        disabled={busy}
        className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
      >
        {save}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
      >
        Cancel
      </button>
    </div>
  );
}

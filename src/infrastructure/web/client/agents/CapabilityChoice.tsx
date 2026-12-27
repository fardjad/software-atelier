/** What an agent of the user does with Auto. */
import type { ClientSnapshot } from "../api.ts";

export function CapabilityChoice({
  snapshot,
  value,
  onChange,
}: {
  readonly snapshot: ClientSnapshot;
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
}) {
  const all = snapshot.agents?.catalog.capabilities ?? [];
  if (all.length === 0) return null;
  return (
    <fieldset>
      <legend className="mb-1">
        What it does with Auto. Choose nothing for everything.
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {all.map((c) => (
          <label
            key={c.id}
            title={c.description}
            className="flex items-center gap-1.5"
          >
            <input
              type="checkbox"
              checked={value.includes(c.id)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...value, c.id]
                    : value.filter((id) => id !== c.id),
                )
              }
            />
            {c.id}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

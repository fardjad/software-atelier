/** The roles that an agent of the user takes. */
import type { ClientSnapshot } from "../api.ts";

export function RoleChoice({
  snapshot,
  value,
  onChange,
}: {
  readonly snapshot: ClientSnapshot;
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
}) {
  const all = snapshot.agents?.catalog.roles ?? [];
  if (all.length === 0) return null;
  return (
    <fieldset>
      <legend className="mb-1">
        Its roles. With Auto, it only gets their work. Choose none for all
        roles.
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {all.map((c) => (
          <label
            key={c.id}
            title={c.work}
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
            {c.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

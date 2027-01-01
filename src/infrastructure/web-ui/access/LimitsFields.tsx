import type { PermissionCatalog } from "../../../model/index.ts";
import type { AccessOverview, RightsView } from "../../protocol/access.ts";
import { PermissionEditor } from "./PermissionEditor.tsx";

/** What somebody may do, in which initiatives, and for a person until when. */
export function LimitsFields({
  catalog,
  initiatives,
  value,
  endLabel,
  onChange,
}: {
  readonly catalog: PermissionCatalog;
  readonly initiatives: AccessOverview["initiatives"];
  readonly value: RightsView;
  /** Without it, there is no end to choose. */
  readonly endLabel?: string;
  readonly onChange: (next: RightsView) => void;
}) {
  const { initiatives: only, ...everywhere } = value;
  return (
    <div className="space-y-4">
      <PermissionEditor
        catalog={catalog}
        lists={value.lists}
        onChange={(lists) => onChange({ ...value, lists })}
      />
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 font-semibold">Where</legend>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={only === undefined}
            onChange={(e) =>
              onChange(
                e.target.checked ? everywhere : { ...value, initiatives: [] },
              )
            }
          />
          <span>In all initiatives, also later ones</span>
        </label>
        {only &&
          initiatives.map(({ id, title }) => (
            <label key={id} className="ml-6 flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0"
                checked={only.includes(id)}
                onChange={(e) =>
                  onChange({
                    ...value,
                    initiatives: e.target.checked
                      ? [...only, id]
                      : only.filter((other) => other !== id),
                  })
                }
              />
              <span>{title}</span>
            </label>
          ))}
      </fieldset>
      {endLabel && (
        <DateField
          label={endLabel}
          value={value.endsAt}
          onChange={(endsAt) => {
            const { endsAt: _before, ...rest } = value;
            onChange(endsAt ? { ...rest, endsAt } : rest);
          }}
        />
      )}
    </div>
  );
}

/** The last moment of the chosen day, where this person is. */
export function DateField({
  label,
  value,
  onChange,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly onChange: (next: string | undefined) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="block font-semibold">{label}</span>
      <input
        type="date"
        className="at-input h-9 px-2"
        min={dayOf(new Date())}
        value={value ? dayOf(new Date(value)) : ""}
        onChange={(e) =>
          onChange(
            e.target.value
              ? new Date(`${e.target.value}T23:59:59`).toISOString()
              : undefined,
          )
        }
      />
    </label>
  );
}

function dayOf(date: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** One year ahead, as Atelier does without a choice. */
export function inOneYear(): string {
  const end = new Date();
  end.setFullYear(end.getFullYear() + 1);
  end.setHours(23, 59, 59, 0);
  return end.toISOString();
}

export const showDate = (time: string): string =>
  new Date(time).toLocaleDateString(undefined, { dateStyle: "medium" });

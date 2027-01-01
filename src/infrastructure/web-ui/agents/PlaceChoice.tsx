/** On which machine somebody runs an agent. Only there if the web app has a public address. */
export function PlaceChoice({
  value,
  onChange,
}: {
  readonly value: boolean;
  readonly onChange: (isElsewhere: boolean) => void;
}) {
  return (
    <fieldset className="space-y-1" data-atelier-component="place-choice">
      <legend className="mb-1 text-sm">Where it runs</legend>
      <label className="flex items-center gap-2">
        <input type="radio" checked={!value} onChange={() => onChange(false)} />
        On the machine of Atelier
      </label>
      <label className="flex items-center gap-2">
        <input type="radio" checked={value} onChange={() => onChange(true)} />
        On another machine or in a container
      </label>
      {value && (
        <p className="at-text-support text-xs">
          Atelier has to be installed there in the same version. The agent works
          with its own copy of your project, and you do not see here which files
          it changed.
        </p>
      )}
    </fieldset>
  );
}

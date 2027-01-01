import {
  type Grant,
  hasGrant,
  type Lists,
  listsOfRole,
  type PermissionCatalog,
  permissionsOf,
  READING_AND_COMMENTING,
  withPermission,
} from "../../../model/index.ts";

/**
 * What a person, a key, or a role may do. The boxes show the result of both lists: unticking one
 * puts it on the block list, which also wins over a set that gains it later.
 */
export function PermissionEditor({
  catalog,
  lists,
  waiting = [],
  onChange,
}: {
  readonly catalog: PermissionCatalog;
  readonly lists: Lists;
  /** Permissions that do not count yet, so nobody can change them here. */
  readonly waiting?: readonly string[];
  readonly onChange: (next: Lists) => void;
}) {
  const { allow, block } = lists;
  const has = permissionsOf(catalog, lists);
  const sources = [...new Set(catalog.sets.map((set) => set.source ?? ""))];
  const toggleSet = (name: string, isOn: boolean) => {
    if (allow === "everything") return;
    const others = allow.filter((g) => !("set" in g && g.set === name));
    const next: readonly Grant[] = isOn ? [...others, { set: name }] : others;
    onChange({ allow: next, block });
  };
  return (
    <div className="space-y-4" data-atelier-component="permission-editor">
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 font-semibold">Starts from</legend>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={allow === "everything"}
            onChange={(e) =>
              onChange({
                allow: e.target.checked
                  ? "everything"
                  : READING_AND_COMMENTING.allow,
                block,
              })
            }
          />
          <span>Everything, also what Atelier or an extension adds later</span>
        </label>
        {allow !== "everything" &&
          sources.map((source) => (
            <div key={source} className="space-y-1.5">
              {sources.length > 1 && (
                <p className="at-text-support pt-1 text-xs font-semibold">
                  {source || "Atelier"}
                </p>
              )}
              {catalog.sets
                .filter((set) => (set.source ?? "") === source)
                .map((set) => (
                  <label key={set.name} className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={hasGrant(allow, { set: set.name })}
                      onChange={(e) => toggleSet(set.name, e.target.checked)}
                    />
                    <span>{set.title}</span>
                  </label>
                ))}
            </div>
          ))}
      </fieldset>
      <fieldset className="space-y-1.5">
        <legend className="mb-1.5 font-semibold">And may</legend>
        {catalog.permissions.map(({ name, description }) => (
          <label key={name} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0"
              checked={has.has(name) && !waiting.includes(name)}
              disabled={waiting.includes(name)}
              onChange={(e) => {
                const isOn = e.target.checked;
                const next = withPermission(catalog, lists, [], name, isOn);
                onChange(listsOfRole(next, []));
              }}
            />
            <span>
              {description}
              {block.includes(name) && (
                <span className="at-text-muted"> (blocked)</span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/** For example "Edit", or "Edit, but not: Write comments and replies". */
export function describeLists(
  catalog: PermissionCatalog,
  { allow, block }: Lists,
): string {
  const names =
    allow === "everything"
      ? ["Everything"]
      : allow.map((grant) =>
          "set" in grant
            ? (catalog.sets.find((s) => s.name === grant.set)?.title ??
              grant.set)
            : grant.permission,
        );
  const without = permissionsOf(catalog, { allow, block: [] });
  const blocked = catalog.permissions
    .filter(({ name }) => block.includes(name) && without.has(name))
    .map(({ description }) => description);
  return `${names.join(", ") || "Nothing"}${blocked.length > 0 ? `, but not: ${blocked.join("; ")}` : ""}`;
}

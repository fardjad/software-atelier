/** The allow list and the block list that each person, key, and role has. */
import {
  type PermissionCatalog,
  type PermissionName,
  READ_AND_COMMENT,
  SEE_OUTPUT,
  SEND_WORK,
  type SetName,
} from "./permissions.ts";

export type Grant =
  { readonly set: SetName } | { readonly permission: PermissionName };

export type AllowList = "everything" | readonly Grant[];

export interface Lists {
  readonly allow: AllowList;
  /** It wins, also over a set that gains the permission later. */
  readonly block: readonly PermissionName[];
}

export const EVERYTHING: Lists = { allow: "everything", block: [] };

/** What a new person and a new key for a program start with. */
export const READING_AND_COMMENTING: Lists = {
  allow: [{ set: READ_AND_COMMENT }],
  block: [],
};

/** Also the permissions that a name was renamed to or split into. */
const withNewNames = (
  { permissions }: PermissionCatalog,
  names: readonly PermissionName[],
): readonly PermissionName[] => [
  ...new Set([
    ...names,
    ...permissions
      .filter((p) => p.replaces?.some((old) => names.includes(old)))
      .map((p) => p.name),
  ]),
];

/** What the lists allow. A name that the catalog does not have allows nothing. */
export function permissionsOf(
  catalog: PermissionCatalog,
  { allow, block }: Lists,
): ReadonlySet<PermissionName> {
  const named =
    allow === "everything"
      ? catalog.permissions.map((p) => p.name)
      : allow.flatMap((grant) =>
          "set" in grant
            ? (catalog.sets.find((s) => s.name === grant.set)?.permissions ??
              [])
            : withNewNames(catalog, [grant.permission]),
        );
  const blocked = new Set(withNewNames(catalog, block));
  const allowed = new Set(named);
  // Whoever sends work has to see what comes of it.
  if (allowed.has(SEND_WORK) && !blocked.has(SEND_WORK)) {
    allowed.add(SEE_OUTPUT);
  }
  return new Set(
    catalog.permissions
      .map((p) => p.name)
      .filter((name) => allowed.has(name) && !blocked.has(name)),
  );
}

export const covers = (
  catalog: PermissionCatalog,
  lists: Lists,
  permission: PermissionName,
): boolean => permissionsOf(catalog, lists).has(permission);

/**
 * The lists as they should be saved after an update that renames or splits a permission. The old
 * names stay for a web app that still has the old version.
 */
export const withRenames = <L extends Partial<Lists>>(
  catalog: PermissionCatalog,
  lists: L,
): L => ({
  ...lists,
  ...(lists.allow && lists.allow !== "everything"
    ? {
        allow: uniqueGrants(
          lists.allow.flatMap((grant): readonly Grant[] =>
            "set" in grant
              ? [grant]
              : withNewNames(catalog, [grant.permission]).map((permission) => ({
                  permission,
                })),
          ),
        ),
      }
    : {}),
  ...(lists.block ? { block: withNewNames(catalog, lists.block) } : {}),
});

const nameOf = (grant: Grant): string =>
  "set" in grant ? `set ${grant.set}` : grant.permission;

export const uniqueGrants = (grants: readonly Grant[]): readonly Grant[] => [
  ...new Map(grants.map((g) => [nameOf(g), g])).values(),
];

export const hasGrant = (allow: AllowList, grant: Grant): boolean =>
  allow === "everything" || allow.some((g) => nameOf(g) === nameOf(grant));

/**
 * What both allow lists have. A set that both name stays a set, so it still gains what the set
 * gains. Otherwise, only the single permissions that both have now are left.
 */
export function inBoth(
  catalog: PermissionCatalog,
  one: AllowList,
  other: AllowList,
): AllowList {
  if (one === "everything") return other;
  if (other === "everything") return one;
  const shared = one.filter((g) => hasGrant(other, g));
  const have = permissionsOf(catalog, { allow: shared, block: [] });
  const others = permissionsOf(catalog, { allow: other, block: [] });
  const single = [...permissionsOf(catalog, { allow: one, block: [] })].filter(
    (p) => others.has(p) && !have.has(p),
  );
  return uniqueGrants([
    ...shared,
    ...single.map((permission) => ({ permission })),
  ]);
}

/** Lists that allow what both allow, and block what one of them blocks. */
export const limitedBy = (
  catalog: PermissionCatalog,
  wanted: Lists,
  limit: Lists,
): Lists => ({
  allow: inBoth(catalog, wanted.allow, limit.allow),
  block: [...new Set([...wanted.block, ...limit.block])],
});

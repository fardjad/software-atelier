/**
 * What an extension adds to what people, keys, and roles may do. Allowing its code is not enough:
 * nothing of this counts before an admin saw who gets it and confirmed it.
 */
import {
  EDIT,
  type Permission,
  type PermissionCatalog,
  type PermissionName,
  READ_AND_COMMENT,
  type SetName,
} from "./permissions.ts";

export type Addition =
  /** For everybody whose allow list is everything, or names it. */
  | { readonly permission: PermissionName }
  /** For everybody who has the set. */
  | { readonly set: SetName; readonly permission: PermissionName }
  /** A set that a role of an extension starts with. */
  | { readonly role: string; readonly set: SetName };

/** A role, with the sets that its Playbook names for it. */
export interface RoleStart {
  readonly id: string;
  readonly startsWith: readonly SetName[];
  readonly fromExtension?: boolean;
}

/** Every role may have these, also one whose Playbook names no sets. */
const ALWAYS: readonly SetName[] = [READ_AND_COMMENT, EDIT];

const nameOf = (addition: Addition): string =>
  JSON.stringify([
    "role" in addition ? addition.role : null,
    "set" in addition ? addition.set : null,
    "permission" in addition ? addition.permission : null,
  ]);

/** One that replaces a confirmed one is not new, because whoever had the old one gets it. */
function permissionCounts(
  { name, replaces = [], fromExtension }: Permission,
  confirmed: ReadonlySet<string>,
  set?: SetName,
): boolean {
  return (
    !fromExtension ||
    [name, ...replaces].some((permission) =>
      confirmed.has(nameOf(set ? { set, permission } : { permission })),
    )
  );
}

const namesOf = (additions: readonly Addition[]): ReadonlySet<string> =>
  new Set(additions.map(nameOf));

/** The catalog without what nobody confirmed yet. */
export function confirmedCatalog(
  { permissions, sets }: PermissionCatalog,
  additions: readonly Addition[],
): PermissionCatalog {
  const confirmed = namesOf(additions);
  const byName = new Map(permissions.map((p) => [p.name, p]));
  return {
    permissions: permissions.filter((p) => permissionCounts(p, confirmed)),
    sets: sets.map((set) => ({
      ...set,
      permissions: set.permissions.filter((name) => {
        const permission = byName.get(name);
        return permission && permissionCounts(permission, confirmed, set.name);
      }),
    })),
  };
}

/** The sets that a role starts with, without those that nobody confirmed yet. */
export function confirmedStart(
  { id, startsWith, fromExtension }: RoleStart,
  additions: readonly Addition[],
): readonly SetName[] {
  if (!fromExtension) return startsWith;
  const confirmed = namesOf(additions);
  return startsWith.filter(
    (set) => ALWAYS.includes(set) || confirmed.has(nameOf({ role: id, set })),
  );
}

export function waitingAdditions(
  catalog: PermissionCatalog,
  roles: readonly RoleStart[],
  additions: readonly Addition[],
): readonly Addition[] {
  const confirmed = confirmedCatalog(catalog, additions);
  const counts = new Set(confirmed.permissions.map((p) => p.name));
  const waiting: Addition[] = [
    ...catalog.permissions
      .filter((p) => !counts.has(p.name))
      .map((p) => ({ permission: p.name })),
    ...catalog.sets.flatMap(({ name: set, permissions }, i) =>
      permissions
        .filter((p) => !confirmed.sets[i]?.permissions.includes(p))
        .map((permission) => ({ set, permission })),
    ),
    ...roles.flatMap((role) => {
      const starts = confirmedStart(role, additions);
      return role.startsWith
        .filter((set) => !starts.includes(set))
        .map((set) => ({ role: role.id, set }));
    }),
  ];
  // The same role is in several initiatives.
  return [...new Map(waiting.map((a) => [nameOf(a), a])).values()];
}

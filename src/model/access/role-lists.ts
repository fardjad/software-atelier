/**
 * What a role may do. Its lists are in a file that is shared through Git, so a pull or an agent can
 * change them. What takes something away counts at once, and what adds something waits until an
 * admin of this machine allows it.
 */
import type { KeyId } from "./actors.ts";
import {
  type AllowList,
  type Grant,
  hasGrant,
  inBoth,
  type Lists,
  permissionsOf,
  uniqueGrants,
} from "./lists.ts";
import type {
  PermissionCatalog,
  PermissionName,
  SetName,
} from "./permissions.ts";

/** Without an allow list, a role has the sets that its Playbook or Core names for it. */
export interface RoleLists {
  readonly allow?: AllowList | undefined;
  readonly block?: readonly PermissionName[] | undefined;
}

export const listsOfRole = (
  { allow, block = [] }: RoleLists,
  startsWith: readonly SetName[],
): Lists => ({ allow: allow ?? startsWith.map((set) => ({ set })), block });

/** The lists after an admin turned one permission of a role on or off. */
export function withPermission(
  catalog: PermissionCatalog,
  lists: RoleLists,
  startsWith: readonly SetName[],
  permission: PermissionName,
  isOn: boolean,
): RoleLists {
  const { allow, block } = listsOfRole(lists, startsWith);
  if (!isOn) return { ...lists, block: [...new Set([...block, permission])] };
  const unblocked = { allow, block: block.filter((p) => p !== permission) };
  if (permissionsOf(catalog, unblocked).has(permission)) {
    return { ...lists, block: unblocked.block };
  }
  return {
    ...unblocked,
    allow: allow === "everything" ? allow : [...allow, { permission }],
  };
}

export interface RolePermissions {
  /** What the role may do now. */
  readonly counts: ReadonlySet<PermissionName>;
  /** What the file adds, and what an admin has not allowed here. */
  readonly waiting: readonly PermissionName[];
}

/** What both the file of a role and what this machine allowed let it do. */
export function rolePermissions(
  catalog: PermissionCatalog,
  file: RoleLists,
  allowed: RoleLists,
  startsWith: readonly SetName[],
): RolePermissions {
  const wanted = permissionsOf(catalog, listsOfRole(file, startsWith));
  const here = permissionsOf(catalog, listsOfRole(allowed, startsWith));
  return {
    counts: new Set([...wanted].filter((p) => here.has(p))),
    waiting: [...wanted].filter((p) => !here.has(p)),
  };
}

/**
 * Takes away from what was allowed what the file takes away, so that it still counts after it
 * disappears from the file.
 */
export function rememberTaken(
  catalog: PermissionCatalog,
  file: RoleLists,
  allowed: RoleLists,
  startsWith: readonly SetName[],
): RoleLists {
  const allow =
    file.allow === undefined && allowed.allow === undefined
      ? undefined
      : inBoth(
          catalog,
          listsOfRole(allowed, startsWith).allow,
          listsOfRole(file, startsWith).allow,
        );
  const block = [...new Set([...(allowed.block ?? []), ...(file.block ?? [])])];
  return {
    ...(allow ? { allow } : {}),
    ...(block.length > 0 ? { block } : {}),
  };
}

/** Allows what an admin just changed in the web app, and nothing else that waits in the file. */
export function allowChange(
  catalog: PermissionCatalog,
  before: RoleLists,
  after: RoleLists,
  allowed: RoleLists,
  startsWith: readonly SetName[],
): RoleLists {
  const listsBefore = listsOfRole(before, startsWith);
  const listsAfter = listsOfRole(after, startsWith);
  const kept = rememberTaken(catalog, after, allowed, startsWith);
  const unblocked = listsBefore.block.filter(
    (p) => !listsAfter.block.includes(p),
  );
  const block = (kept.block ?? []).filter((p) => !unblocked.includes(p));
  const allow = withAdded(
    kept.allow,
    listsBefore.allow,
    after.allow,
    startsWith,
  );
  return {
    ...(allow ? { allow } : {}),
    ...(block.length > 0 ? { block } : {}),
  };
}

function withAdded(
  kept: AllowList | undefined,
  before: AllowList,
  after: AllowList | undefined,
  startsWith: readonly SetName[],
): AllowList | undefined {
  if (kept === "everything") return after === undefined ? undefined : kept;
  if (after === "everything") return before === after ? kept : after;
  const starts = startsWith.map((set) => ({ set }));
  const allowed = uniqueGrants([
    ...(kept ?? starts),
    ...(after ?? starts).filter((grant: Grant) => !hasGrant(before, grant)),
  ]);
  if (after !== undefined) return allowed;
  // Back to what the Playbook names, which then also follows an update of it.
  return starts.every((grant) => hasGrant(allowed, grant))
    ? undefined
    : allowed;
}

/** A key of a CLI that may do something which a role may not. */
export interface StrongerKey {
  readonly keyId: KeyId;
  readonly more: readonly PermissionName[];
}

/**
 * The keys because of which the shell of a role is blocked. A shell runs as the user, so it could
 * call Atelier with one of them and do more than the role may.
 */
export const strongerKeys = (
  role: ReadonlySet<PermissionName>,
  cliKeys: readonly {
    readonly keyId: KeyId;
    readonly permissions: ReadonlySet<PermissionName>;
  }[],
): readonly StrongerKey[] =>
  cliKeys
    .map(({ keyId, permissions }) => ({
      keyId,
      more: [...permissions].filter((p) => !role.has(p)),
    }))
    .filter(({ more }) => more.length > 0);

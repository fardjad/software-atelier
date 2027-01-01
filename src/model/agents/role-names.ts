import { nameIn, shortName } from "../access/index.ts";

/**
 * The role that code means with a name: one of its own, one with exactly this name, or the first
 * one that is called so. The roles of the Playbook come before those of its extensions.
 */
export const findRoleId = (
  roles: readonly { readonly id: string }[],
  name: string,
  namespace?: string,
): string | undefined => {
  const isKnown = (id: string) => roles.some((r) => r.id === id);
  const own = namespace && nameIn(namespace, name);
  if (own && isKnown(own)) return own;
  if (isKnown(name)) return name;
  return roles.find((r) => shortName(r.id) === name)?.id;
};

/**
 * The names from before roles had namespaces, with the id that the role has now. A name that
 * several roles could mean stays, because a model key must not reach another role.
 */
export function renamedRoles(
  roleIds: readonly string[],
  savedNames: readonly string[],
): readonly { readonly from: string; readonly to: string }[] {
  return savedNames.flatMap((from) => {
    if (from.includes(".") || roleIds.includes(from)) return [];
    const [to, another] = roleIds.filter((id) => shortName(id) === from);
    return to && !another ? [{ from, to }] : [];
  });
}

export const HELPER_TOOL_PREFIX = "atelier_ask_";

/** The tool with which an agent asks this role. Models accept no dots in the name of a tool. */
export const helperToolName = (roleId: string): string =>
  `${HELPER_TOOL_PREFIX}${roleId.replaceAll(".", "_")}`;

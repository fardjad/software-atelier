/**
 * Names of roles, permissions, and sets. One from a Playbook or an extension starts with its
 * namespace, such as `translations.publish`, and one of Core has none.
 */

/** What somebody outside Core can call a role, a permission, or a set in their code. */
export const SHORT_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The name that somebody outside Core gives something, with the namespace in front. */
export const nameIn = (namespace: string, name: string): string =>
  `${namespace}.${name}`;

/** The name without its namespace. */
export const shortName = (name: string): string =>
  name.slice(name.lastIndexOf(".") + 1);

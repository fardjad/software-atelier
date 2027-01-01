import {
  type AccessBundle,
  type AccessSource,
  CORE_PERMISSIONS,
  EDIT,
  extendPermissions,
  findSet,
  type PermissionCatalog,
} from "../access/index.ts";
import {
  CORE_ROLES,
  extendRoleCatalog,
  type RoleCatalog,
} from "../agents/index.ts";
import type { CollectionSpec } from "../workspace/index.ts";
import type { PlaybookBundle } from "./playbook.ts";
import type { OwnedValidator } from "./validation.ts";

/** A Playbook, and then the extensions of that Playbook. */
export const bundlesFor = (
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): readonly PlaybookBundle[] => [
  ...bundles.filter((b) => b.manifest.id === playbookId),
  ...bundles.filter((b) => b.manifest.extendsPlaybookId === playbookId),
];

/** The collections of a Playbook, and of the extensions of that Playbook. */
export const collectionsOf = (
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): readonly CollectionSpec[] =>
  bundlesFor(bundles, playbookId).flatMap((b) => b.collections);

/** The rules of a Playbook and of its extensions, with the id of the one that each is from. */
export const validatorsOf = (
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): readonly OwnedValidator[] =>
  bundlesFor(bundles, playbookId).flatMap(({ manifest, validators = [] }) =>
    validators.map((validate) => ({ playbook: manifest.id, validate })),
  );

/** The roles of Core, of a Playbook, and of the extensions of that Playbook, in this order. */
export function roleCatalogOf(
  bundles: readonly PlaybookBundle[],
  playbookId: string,
): RoleCatalog {
  const own = bundlesFor(bundles, playbookId);
  const permissions = permissionCatalogOf(own.map(accessOf));
  return own.reduce((all, bundle) => {
    const source = accessOf(bundle);
    const roles = bundle.roles?.roles?.map((role) => ({
      ...role,
      sets: (role.sets ?? [EDIT]).map((name) => {
        const set = findSet(permissions, name, source);
        if (set) return set.name;
        throw new Error(
          `The role "${role.id}" names the unknown permission set "${name}".`,
        );
      }),
    }));
    return extendRoleCatalog(
      all,
      { ...bundle.roles, ...(roles ? { roles } : {}) },
      source.id,
    );
  }, CORE_ROLES);
}

/** What a Playbook or an extension adds to the permissions, with its name. */
export type AccessOfSource = AccessSource & AccessBundle;

export const accessOf = ({
  manifest,
  access,
}: PlaybookBundle): AccessOfSource => ({
  id: manifest.id,
  extendsId: manifest.extendsPlaybookId,
  ...(access ? { access } : {}),
});

/**
 * All permissions and sets, with those of Core. Whatever extends a Playbook comes after it, because
 * it can add to its sets.
 */
export const permissionCatalogOf = (
  sources: readonly AccessOfSource[],
): PermissionCatalog =>
  [
    ...sources.filter((s) => !s.extendsId),
    ...sources.filter((s) => s.extendsId),
  ].reduce(
    (all, { access, ...source }) =>
      extendPermissions(all, access ?? {}, source),
    CORE_PERMISSIONS,
  );

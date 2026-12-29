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
  const catalog = own.reduce(
    (all, { roles }) => extendRoleCatalog(all, roles ?? {}),
    CORE_ROLES,
  );
  return {
    ...catalog,
    roles: catalog.roles.map((role) => {
      const from = own.find((b) => b.roles?.roles?.includes(role));
      return from ? { ...role, playbook: from.manifest.id } : role;
    }),
  };
}

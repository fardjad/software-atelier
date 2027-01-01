/** Gives the access area what it has to know about roles, which are in the files of initiatives. */
import type { RoleFiles, RoleHere } from "../../application/access/index.ts";
import { InitiativeNotFoundError } from "../../application/workspace/index.ts";
import { localNameOf } from "../../model/index.ts";
import type { UseCases } from "../shared/atelier.ts";

export function rolesOfInitiatives({
  contentChanges,
  loadPlaybooks,
  manageInitiatives,
  manageRoles,
}: UseCases): RoleFiles {
  const withOrigin = <R extends RoleHere>(role: R): R => ({
    ...role,
    fromExtension: loadPlaybooks.registry.isFromExtension(role.id),
  });
  return {
    async find(initiative, id) {
      try {
        const role = await contentChanges.inInitiative(initiative, () =>
          manageRoles.findRole(id),
        );
        return role && withOrigin(role);
      } catch (err) {
        if (err instanceof InitiativeNotFoundError) return null;
        throw err;
      }
    },
    async all() {
      const initiatives = await manageInitiatives.listInitiatives();
      return Promise.all(
        initiatives.map(async (initiative) => {
          const name = localNameOf(initiative);
          const roles = await contentChanges.inInitiative(name, () =>
            manageRoles.listRolesHere(),
          );
          return {
            initiative: name,
            title: initiative.title,
            roles: roles.map(withOrigin),
          };
        }),
      );
    },
    save: (initiative, role, lists) =>
      contentChanges.inInitiative(initiative, () =>
        manageRoles.changeLists(role, lists),
      ),
  };
}

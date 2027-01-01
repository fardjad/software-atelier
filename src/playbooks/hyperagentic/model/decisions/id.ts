import { nameIn } from "../../../../model/index.ts";

/** For its command, its routes, its roles, its placeholders, and results. */
export const PLAYBOOK_ID = "hyperagentic";

/** The id under which Atelier knows and saves a role of this Playbook. */
export const roleIdOf = (role: { readonly id: string }): string =>
  nameIn(PLAYBOOK_ID, role.id);

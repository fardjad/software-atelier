/** The permissions as they count now, without what an extension adds and no admin confirmed. */
import {
  accessIn,
  confirmedCatalog,
  confirmedStart,
  type PermissionCatalog,
  type Registry,
  type SetName,
} from "../../model/index.ts";
import type { Here, RoleHere } from "./ports.ts";

export const catalogIn = (
  registry: Registry,
  { permissions, workspace }: Here,
): PermissionCatalog =>
  confirmedCatalog(permissions(), accessIn(registry, workspace).confirmed);

export const startIn = (
  registry: Registry,
  { workspace }: Here,
  role: RoleHere,
): readonly SetName[] =>
  confirmedStart(role, accessIn(registry, workspace).confirmed);

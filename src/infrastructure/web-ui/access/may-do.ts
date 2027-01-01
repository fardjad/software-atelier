import type { ActorRef, PermissionName } from "../../../model/index.ts";
import { isStaticReadOnlyMode } from "../api.ts";
import { meNow } from "./session.ts";

/** Whether whoever is here wrote something. An exported website does not know. */
export function isYours(
  author: Pick<ActorRef, "actorId"> | undefined,
): boolean {
  const me = meNow();
  return me !== null && me.id === author?.actorId;
}

/**
 * Whether whoever is here may do something, so that a screen shows only controls that work. The
 * web app checks it again. An exported website can change nothing. The page is drawn again when
 * this changes.
 */
export function mayDo(permission: PermissionName): boolean {
  if (isStaticReadOnlyMode()) return false;
  const me = meNow();
  return me !== null && (me.isAdmin || me.permissions.includes(permission));
}

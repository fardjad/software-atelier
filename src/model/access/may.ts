/** The one rule that says who may do what. */
import type { ActorKind } from "./actors.ts";
import { covers, type Lists } from "./lists.ts";
import type { PermissionCatalog, PermissionName } from "./permissions.ts";

/**
 * The local name of an initiative, as `.atelier/.local/` has it. It ends with the time of its
 * creation, and only that time counts, because the id in front can change.
 */
export type InitiativeName = string;

export interface Limits {
  readonly lists: Lists;
  /** Without it, all initiatives, also later ones. */
  readonly initiatives?: readonly InitiativeName[] | undefined;
}

/** Whoever sent a key that works, with what Atelier saved about them. */
export type Asker =
  | {
      readonly kind: "user" | "cli" | "client";
      readonly key: Limits;
      /** What the person of the key may do now. */
      readonly person: Limits & { readonly admin: boolean };
    }
  | { readonly kind: "controller" }
  | {
      /** A role has no parent, so only its own permissions count. */
      readonly kind: "agent";
      readonly permissions: ReadonlySet<PermissionName>;
      readonly initiative: InitiativeName;
    };

const createdAt = (name: InitiativeName) =>
  name.slice(name.lastIndexOf("-") + 1);

export const isAmong = (
  initiative: InitiativeName,
  initiatives: readonly InitiativeName[] | undefined,
): boolean =>
  !initiatives ||
  initiatives.some((other) => createdAt(other) === createdAt(initiative));

/** Admin rights are no permission. Only the browser key of an admin ever has them. */
export const isAdmin = (asker: Asker): boolean =>
  asker.kind === "user" && asker.person.admin;

/** Whether somebody can only work in some initiatives, and so cannot create another one. */
export const isLimitedToInitiatives = (asker: Asker): boolean =>
  asker.kind === "agent" ||
  (asker.kind !== "controller" &&
    !isAdmin(asker) &&
    [asker.key, asker.person].some((l) => l.initiatives !== undefined));

/** Whether an initiative exists for somebody. What is about no initiative is there for all. */
export const canReach = (
  asker: Asker,
  initiative: InitiativeName | undefined,
): boolean => {
  if (initiative === undefined || isAdmin(asker)) return true;
  if (asker.kind === "agent") return isAmong(initiative, [asker.initiative]);
  if (asker.kind === "controller") return false;
  return [asker.key, asker.person].every((l) =>
    isAmong(initiative, l.initiatives),
  );
};

/** Whether two people can meet, because there is an initiative that both can open. */
export function canMeet(one: Asker, other: Asker): boolean {
  const limits = [one, other].flatMap((asker) =>
    "person" in asker
      ? [asker.key.initiatives, asker.person.initiatives].filter((i) => !!i)
      : [],
  );
  return (
    limits.length === 0 ||
    limits.flat().some((i) => canReach(one, i) && canReach(other, i))
  );
}

/** Whether somebody may do something, in an initiative or outside of all of them. */
export function may(
  catalog: PermissionCatalog,
  asker: Asker,
  permission: PermissionName,
  initiative?: InitiativeName,
): boolean {
  if (asker.kind === "controller") return false;
  if (isAdmin(asker)) return true;
  if (!canReach(asker, initiative)) return false;
  if (asker.kind === "agent") return asker.permissions.has(permission);
  return [asker.key, asker.person].every((l) =>
    covers(catalog, l.lists, permission),
  );
}

/**
 * What a route, an operation, a command, or a message needs: a permission, or a kind of key.
 * `public` needs none at all.
 */
export type Need =
  "admin" | "person" | "controller" | "public" | (PermissionName & {});

const KINDS: Readonly<Partial<Record<Need, ActorKind>>> = {
  person: "user",
  controller: "controller",
};

/** Whether somebody has what is needed. Nobody is `undefined`. */
export function meets(
  catalog: PermissionCatalog,
  asker: Asker | undefined,
  need: Need,
  initiative?: InitiativeName,
): boolean {
  if (need === "public") return true;
  if (!asker) return false;
  if (need === "admin") return isAdmin(asker);
  const kind = KINDS[need];
  if (kind) return asker.kind === kind;
  return may(catalog, asker, need, initiative);
}

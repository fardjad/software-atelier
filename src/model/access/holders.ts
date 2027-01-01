/** Who stands behind a key, a link, or something that was done earlier, and what they may do now. */
import type { ActorId, ActorRef, KeyId } from "./actors.ts";
import {
  type AccessKey,
  hasAccess,
  isOver,
  keyProblem,
  type Person,
  type Rights,
  type SignInLink,
  type WorkspaceKey,
} from "./keys.ts";
import type { Asker } from "./may.ts";
import {
  accessIn,
  entryOf,
  isDistrusted,
  isNamedAdmin,
  type Registry,
} from "./registry.ts";
import type { AskSso } from "./sso.ts";

/** Where and when somebody asks, and what the extension that signs people in says. */
export interface Moment {
  readonly workspace: WorkspaceKey;
  readonly now: Date;
  /** Without it, nobody who came through such an extension gets anything. */
  readonly sso?: AskSso | undefined;
}

/** What somebody may do in a workspace now. */
export interface Standing {
  readonly admin: boolean;
  /** Without admin rights, or with a key that is not of a browser, only these count. */
  readonly rights: Rights;
}

/**
 * What somebody may do now, wherever it is decided. Null if they have no access. `no-answer` if
 * only the extension that signs people in could say it, and it does not.
 *
 * The end of the rights can be over. It then ends keys, and not the access.
 */
export function standingOf(
  registry: Registry,
  id: ActorId,
  { workspace, now, sso }: Moment,
): Standing | "no-answer" | null {
  const access = accessIn(registry, workspace);
  const rights = entryOf(access.rights, id);
  if (!rights || !hasAccess(rights, now)) return null;
  // Whoever is an admin here stays one, whatever an extension says.
  if (isNamedAdmin(registry, workspace, id)) return { admin: true, rights };
  if (!access.sso) return { admin: false, rights };
  if (!entryOf(access.sso.people, id)) return null;
  const answer = sso?.(id) ?? "no-answer";
  if (answer === "refused") return null;
  if (answer === "no-answer") return answer;
  const { admin, lists, initiatives, keysEndAt } = answer;
  return {
    admin,
    rights: {
      lists: {
        allow: lists.allow,
        // The extension gives, and an admin here can take away.
        block: [...new Set([...lists.block, ...rights.lists.block])],
      },
      ...(initiatives ? { initiatives } : {}),
      ...(keysEndAt ? { endsAt: keysEndAt } : {}),
    },
  };
}

/** A key that works, with its person. */
export interface KeyHolder extends Standing {
  readonly key: AccessKey;
  readonly person: Person;
}

/** Whoever holds a key of this workspace, if the key works and its person still has access. */
export function findHolder(
  registry: Registry,
  id: KeyId,
  moment: Moment,
): KeyHolder | "no-answer" | null {
  const key = entryOf(registry.keys, id);
  const signingKey = registry.signingKey?.publicKey;
  if (!key || !signingKey || keyProblem(key, { ...moment, signingKey })) {
    return null;
  }
  const holder = withPerson(registry, key, moment);
  return holder !== null &&
    holder !== "no-answer" &&
    isOver(holder.rights.endsAt, moment.now)
    ? null
    : holder;
}

/** The same, if it makes no difference why a key does not work now. */
export function holderOf(
  registry: Registry,
  id: KeyId,
  moment: Moment,
): KeyHolder | null {
  const holder = findHolder(registry, id, moment);
  return holder === "no-answer" ? null : holder;
}

function withPerson(
  registry: Registry,
  key: AccessKey,
  moment: Moment,
): KeyHolder | "no-answer" | null {
  const person = entryOf(registry.people, key.person);
  const standing = person && standingOf(registry, person.id, moment);
  if (!standing) return null;
  if (standing === "no-answer") return standing;
  // Its rights are more than those of somebody who is no admin.
  if (key.kind === "controller" && !standing.admin) return null;
  return { key, person, ...standing };
}

/**
 * Whoever stands behind something that was done earlier. Its key can have run out since then, and
 * can be from another workspace of this machine, for example because you moved the folder. Null if
 * the registry does not know it, if somebody ended it, or if the person has no access any more.
 */
export function backerOf(
  registry: Registry,
  { actorId, kind, keyId }: ActorRef,
  moment: Moment,
): KeyHolder | "no-answer" | null {
  const key = entryOf(registry.keys, keyId);
  if (!key || isDistrusted(key)) return null;
  if (key.signingKey !== registry.signingKey?.publicKey) return null;
  // What is saved can say anything, so it has to fit the key.
  const fits =
    kind === "agent"
      ? key.kind === "controller"
      : key.kind === kind && key.person === actorId;
  return fits ? withPerson(registry, key, moment) : null;
}

export const askerOf = ({ key, admin, rights }: KeyHolder): Asker =>
  key.kind === "controller"
    ? { kind: "controller" }
    : {
        kind: key.kind,
        key: key.limits ?? { lists: { allow: [], block: [] } },
        person: { ...rights, admin },
      };

/** Whether a link can still be used. It ends with the key that made it. */
export function linkWorks(
  registry: Registry,
  link: Pick<
    SignInLink,
    "workspace" | "for" | "madeBy" | "needsAdmin" | "expiresAt"
  >,
  moment: Moment,
): boolean {
  const { workspace, now } = moment;
  if (link.workspace !== workspace || isOver(link.expiresAt, now)) return false;
  if (link.madeBy === "serve") return true;
  const { sso } = accessIn(registry, workspace);
  if (link.madeBy === "sso") return sso !== undefined;
  const isForAdmin =
    typeof link.for === "string" && isNamedAdmin(registry, workspace, link.for);
  // Everybody else comes through the extension then.
  if (sso && !isForAdmin) return false;
  const maker = holderOf(registry, link.madeBy, moment);
  return maker !== null && (maker.admin || !link.needsAdmin);
}

/** Keys, the people that they belong to, and the links and requests that become one. */
import type { ActorId, KeyId, KeyKind } from "./actors.ts";
import {
  EVERYTHING,
  type Lists,
  limitedBy,
  READING_AND_COMMENTING,
} from "./lists.ts";
import { isAmong, type Limits } from "./may.ts";
import type { PermissionCatalog } from "./permissions.ts";

/** An ISO date with its time. */
export type Time = string;

/** The workspace, which is its folder together with the random id in `.atelier/.local/`. */
export type WorkspaceKey = string;

export interface Identity {
  /** The extension that signed the person in. */
  readonly provider: string;
  /** Whom it asked, and the id that the person has there. */
  readonly issuer: string;
  readonly externalId: string;
}

export interface Person {
  readonly id: ActorId;
  /** No two people have the same. */
  readonly name: string;
  readonly identities?: readonly Identity[];
}

/** What a person may do in one workspace. */
export interface Rights extends Limits {
  readonly endsAt?: Time | undefined;
}

export type EndedBy =
  /** Its person ended it, or an admin did, because somebody else may have it. */
  "person" | "admin" | "logout" | "replaced" | "signing-key";

/** `serve` for a link that it printed, and `sso` for one of an extension that signs people in. */
export type Maker = KeyId | "serve" | "sso";

export interface AccessKey {
  readonly id: KeyId;
  /** Also of a controller key, whose person made it. */
  readonly person: ActorId;
  readonly name: string;
  readonly kind: KeyKind;
  readonly workspace: WorkspaceKey;
  /** The public half of the signing key that signed it. */
  readonly signingKey: string;
  /** A controller key has none, because its rights are fixed. */
  readonly limits?: Limits;
  readonly madeBy: Maker;
  readonly createdAt: Time;
  readonly expiresAt: Time;
  readonly lastUsedAt?: Time;
  readonly endedAt?: Time;
  readonly endedBy?: EndedBy;
  /** Where a browser used it. */
  readonly addresses?: readonly string[];
}

/** For somebody whom the registry does not have yet. */
export interface NewPerson {
  readonly name: string;
}

export interface SignInLink {
  readonly codeHash: string;
  readonly workspace: WorkspaceKey;
  readonly for: ActorId | NewPerson;
  /** What the person may do here from then on. Missing for somebody who has access already. */
  readonly rights?: Rights;
  /** Of the browser key. */
  readonly limits: Limits;
  /** Without it, the key lasts as long as any other. */
  readonly keyExpiresAt?: Time;
  readonly madeBy: Maker;
  /** It does what only an admin may do, so it counts only while its maker is one. */
  readonly needsAdmin?: boolean;
  readonly expiresAt: Time;
}

/** A CLI or a controller that waits until a person allows it in the browser. */
export interface AccessRequest {
  readonly kind: "cli" | "controller";
  readonly codeHash: string;
  readonly workspace: WorkspaceKey;
  /** Only the command that asked can get the key. */
  readonly pollHash: string;
  readonly expiresAt: Time;
  readonly allowed?: {
    readonly by: KeyId;
    /** Of the key. */
    readonly name: string;
    readonly limits?: Limits;
    readonly keyExpiresAt: Time;
  };
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A link for yourself, and the code of a request. */
export const CODE_LASTS_MS = 10 * MINUTE;
export const INVITATION_LASTS_MS = DAY;
export const UNUSED_KEY_LASTS_MS = 30 * DAY;

/** One year ahead, unless somebody chooses another date. */
export function defaultKeyEnd(now: Date): Time {
  const end = new Date(now);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  return end.toISOString();
}

export const isOver = (at: Time | undefined, now: Date): boolean =>
  at !== undefined && Date.parse(at) <= now.getTime();

/** Whether somebody still has access. Rights that are missing give none. */
export const hasAccess = (rights: Rights | undefined, now: Date): boolean =>
  rights !== undefined && !isOver(rights.endsAt, now);

export type KeyProblem =
  "other-workspace" | "ended" | "expired" | "unused" | "other-signing-key";

/** Why a key does not work, or null. Whether its person still has access is checked apart. */
export function keyProblem(
  key: AccessKey,
  here: {
    readonly workspace: WorkspaceKey;
    readonly signingKey: string;
    readonly now: Date;
  },
): KeyProblem | null {
  const { now } = here;
  if (key.workspace !== here.workspace) return "other-workspace";
  if (key.endedAt !== undefined) return "ended";
  if (key.signingKey !== here.signingKey) return "other-signing-key";
  if (isOver(key.expiresAt, now)) return "expired";
  const used = Date.parse(key.lastUsedAt ?? key.createdAt);
  return now.getTime() - used >= UNUSED_KEY_LASTS_MS ? "unused" : null;
}

/** What a new key starts with. A controller key has no lists. */
export const startingLists = (kind: Exclude<KeyKind, "controller">): Lists =>
  kind === "client" ? READING_AND_COMMENTING : EVERYTHING;

/** Admins make keys with what they choose. Everybody else gives at most what their browser has. */
export function limitsOfNewKey(
  catalog: PermissionCatalog,
  wanted: Limits,
  maker: { readonly admin: boolean; readonly key: Limits },
): Limits {
  if (maker.admin) return wanted;
  const { initiatives: own } = maker.key;
  const initiatives = wanted.initiatives
    ? wanted.initiatives.filter((name) => isAmong(name, own))
    : own;
  return {
    lists: limitedBy(catalog, wanted.lists, maker.key.lists),
    ...(initiatives ? { initiatives } : {}),
  };
}

/** The earlier one of the end that somebody chose and the end of the access of the person. */
export const keyEndWithin = (
  wanted: Time,
  rights: Pick<Rights, "endsAt"> | undefined,
): Time =>
  rights?.endsAt && Date.parse(rights.endsAt) < Date.parse(wanted)
    ? rights.endsAt
    : wanted;

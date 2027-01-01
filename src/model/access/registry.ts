/**
 * What this machine knows about people and keys. It is outside of all workspaces, and only the web
 * app changes it. Every change copies what it does not know, so that a newer version loses nothing.
 */
import type { ActorId, ActorRef, KeyId } from "./actors.ts";
import type { Addition } from "./additions.ts";
import {
  type AccessKey,
  type AccessRequest,
  type EndedBy,
  isOver,
  type Person,
  type Rights,
  type SignInLink,
  type WorkspaceKey,
} from "./keys.ts";
import { EVERYTHING } from "./lists.ts";
import { type InitiativeName, isAmong } from "./may.ts";
import type { RoleLists } from "./role-lists.ts";
import type { SsoHere } from "./sso.ts";

/** Where the signing key is: the password store, or the variable if there is none. */
export type SigningKeySource = "store" | "variable";

/** Who holds a key, as it is saved with what they do. Also of a key that ended. */
export function actorOfKey(
  { keys, people }: Pick<Registry, "keys" | "people">,
  id: KeyId,
): ActorRef | undefined {
  const key = entryOf(keys, id);
  const person = key && entryOf(people, key.person);
  return person
    ? { actorId: person.id, name: person.name, kind: key.kind, keyId: key.id }
    : undefined;
}

export interface AllowedExtension {
  /** Of all code that it runs. */
  readonly digest: string;
  /** Missing if it was allowed before there was a login. */
  readonly allowedBy?: ActorId;
}

/** What counts in one workspace. */
export interface WorkspaceAccess {
  /** Whether an admin trusts the project. Without an answer, Atelier asks. */
  readonly trust?: { readonly trusted: boolean; readonly by?: ActorId };
  readonly admins: readonly ActorId[];
  /** Set if an admin chose an extension that signs people in. */
  readonly sso?: SsoHere | undefined;
  /** Admins have rights too. They limit their keys, except those of a browser. */
  readonly rights: Readonly<Record<ActorId, Rights>>;
  /** What this machine allowed for the roles of each initiative. */
  readonly allowed: Readonly<
    Record<InitiativeName, Readonly<Record<string, RoleLists>>>
  >;
  readonly extensions: Readonly<Record<string, AllowedExtension>>;
  /** What extensions add and an admin confirmed. The rest waits. */
  readonly confirmed: readonly Addition[];
}

export interface Registry {
  /** The current one. The web app does not start with another one before somebody accepts it. */
  readonly signingKey?: {
    readonly from: SigningKeySource;
    readonly publicKey: string;
  };
  /** You: whoever used the first link that `serve` printed. Its later links sign you in again. */
  readonly self?: ActorId;
  readonly people: Readonly<Record<ActorId, Person>>;
  /** Also those that ended, because work that they sent can still wait. */
  readonly keys: Readonly<Record<KeyId, AccessKey>>;
  readonly links: Readonly<Record<string, SignInLink>>;
  readonly requests: Readonly<Record<string, AccessRequest>>;
  readonly workspaces: Readonly<Record<WorkspaceKey, WorkspaceAccess>>;
}

export const EMPTY_REGISTRY: Registry = {
  people: {},
  keys: {},
  links: {},
  requests: {},
  workspaces: {},
};

const EMPTY_WORKSPACE: WorkspaceAccess = {
  admins: [],
  rights: {},
  allowed: {},
  extensions: {},
  confirmed: [],
};

/**
 * Names a workspace by its folder and the random id in it. Another project that is put in the same
 * folder later has another id, so nothing of the first one counts for it.
 */
export const workspaceKeyOf = (folder: string, id: string): WorkspaceKey =>
  `${id}:${folder}`;

/** Names come from requests too, so what every object has does not count. */
export const entryOf = <T>(
  entries: Readonly<Record<string, T>>,
  name: string,
): T | undefined => (Object.hasOwn(entries, name) ? entries[name] : undefined);

export const accessIn = (
  registry: Registry,
  workspace: WorkspaceKey,
): WorkspaceAccess => ({
  ...EMPTY_WORKSPACE,
  ...entryOf(registry.workspaces, workspace),
});

/** What this machine allowed for a role. Nothing means what its Playbook names. */
export function allowedFor(
  { allowed }: Pick<WorkspaceAccess, "allowed">,
  initiative: InitiativeName,
  roleId: string,
): RoleLists {
  // The id in front of the name can have changed, and the initiative is still the same one.
  const name = Object.keys(allowed).find((n) => isAmong(n, [initiative]));
  const roles = name === undefined ? undefined : allowed[name];
  return (roles && entryOf(roles, roleId)) ?? {};
}

export const changeAccess = (
  registry: Registry,
  workspace: WorkspaceKey,
  change: (access: WorkspaceAccess) => Partial<WorkspaceAccess>,
): Registry => {
  const access = accessIn(registry, workspace);
  return {
    ...registry,
    workspaces: {
      ...registry.workspaces,
      [workspace]: { ...access, ...change(access) },
    },
  };
};

export const isNamedAdmin = (
  registry: Registry,
  workspace: WorkspaceKey,
  person: ActorId,
): boolean => accessIn(registry, workspace).admins.includes(person);

/** Makes somebody an admin, which replaces their lists and takes away the end of their access. */
export const withAdmin = (
  registry: Registry,
  workspace: WorkspaceKey,
  person: ActorId,
): Registry =>
  changeAccess(registry, workspace, ({ admins, rights }) =>
    admins.includes(person)
      ? {}
      : {
          admins: [...admins, person],
          rights: { ...rights, [person]: { lists: EVERYTHING } },
        },
  );

/** Reasons after which nobody can trust what the key did. The other two say nothing about it. */
const DISTRUST: readonly EndedBy[] = ["person", "admin", "signing-key"];

export const isDistrusted = ({ endedBy }: Pick<AccessKey, "endedBy">) =>
  endedBy !== undefined && DISTRUST.includes(endedBy);

/**
 * Ends keys. One that ended by a logout or was replaced can still be ended for a stronger reason,
 * so that whoever stole it cannot save their tasks by logging out.
 */
export function endKeys(
  registry: Registry,
  which: (key: AccessKey) => boolean,
  endedBy: EndedBy,
  now: Date,
): Registry {
  const ends = (key: AccessKey) =>
    which(key) &&
    (key.endedAt === undefined ||
      (!isDistrusted(key) && DISTRUST.includes(endedBy)));
  return {
    ...registry,
    keys: Object.fromEntries(
      Object.entries(registry.keys).map(([id, key]) => [
        id,
        ends(key) ? { ...key, endedAt: now.toISOString(), endedBy } : key,
      ]),
    ),
  };
}

/**
 * Ends the keys of somebody whose access is over. New access does not bring them back, so call it
 * before you give them any.
 */
export function withoutOldKeys(
  registry: Registry,
  workspace: WorkspaceKey,
  person: ActorId,
  now: Date,
): Registry {
  const { rights } = accessIn(registry, workspace);
  return isOver(entryOf(rights, person)?.endsAt, now)
    ? endKeys(
        registry,
        (key) => key.workspace === workspace && key.person === person,
        "admin",
        now,
      )
    : registry;
}

export const dropLinks = (
  registry: Registry,
  which: (link: SignInLink) => boolean,
): Registry => ({
  ...registry,
  links: Object.fromEntries(
    Object.entries(registry.links).filter(([, link]) => !which(link)),
  ),
});

/**
 * Makes another signing key the current one. It ends every key in every workspace, and saves that,
 * so that they do not work again if the old signing key comes back.
 */
export const withSigningKey = (
  registry: Registry,
  signingKey: NonNullable<Registry["signingKey"]>,
  now: Date,
): Registry => ({
  ...dropLinks(
    endKeys(
      registry,
      (key) => key.signingKey !== signingKey.publicKey,
      "signing-key",
      now,
    ),
    () => true,
  ),
  requests: {},
  signingKey: { ...registry.signingKey, ...signingKey },
});

export const isSameName = (one: string, other: string) =>
  one.localeCompare(other, undefined, { sensitivity: "accent" }) === 0;

/** Two people with one name could not be told apart, so capital letters make no difference. */
export const isNameTaken = (
  registry: Registry,
  name: string,
  except?: ActorId,
): boolean =>
  Object.values(registry.people).some(
    (p) => p.id !== except && isSameName(p.name, name),
  );

/** The name, or with a number after it if somebody else has it. */
export function freeName(registry: Registry, name: string): string {
  if (!isNameTaken(registry, name)) return name;
  for (let n = 2; ; n++) {
    if (!isNameTaken(registry, `${name} ${n}`)) return `${name} ${n}`;
  }
}

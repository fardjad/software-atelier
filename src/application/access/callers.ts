/** Who makes a change to keys or people. It is looked up again while the registry is locked. */
import {
  type AccessKey,
  type ActorId,
  type ActorRef,
  accessIn,
  entryOf,
  holderOf,
  type KeyHolder,
  type KeyId,
  type Moment,
  type Registry,
} from "../../model/index.ts";
import type { Here } from "./ports.ts";

/** Where the rules find out who may do what. */
export const momentOf = ({
  workspace,
  now,
  sso,
}: Pick<Here, "workspace" | "now" | "sso">): Moment => ({
  workspace,
  now: now(),
  sso: sso?.about,
});

/** Somebody asked for something that they may not do. */
export class AccessDeniedError extends Error {
  override readonly name = "AccessDeniedError";
}

/** The people behind these keys, for whom the extension that signs people in is asked. */
export const peopleOf = (
  registry: Registry,
  keys: Iterable<string>,
): readonly ActorId[] =>
  [...keys].flatMap((id) => entryOf(registry.keys, id)?.person ?? []);

export const peopleBehind = (
  registry: Registry,
  actors: readonly ActorRef[],
): readonly ActorId[] =>
  peopleOf(
    registry,
    actors.map(({ keyId }) => keyId),
  );

/** Everybody with access here, for what is about all of them. */
export const everybodyIn = (
  registry: Registry,
  { workspace }: Pick<Here, "workspace">,
): readonly ActorId[] => Object.keys(accessIn(registry, workspace).rights);

/** Only a browser speaks for a person. An agent can have every other key. */
export function requirePerson(
  registry: Registry,
  by: KeyId,
  here: Pick<Here, "workspace" | "now" | "sso">,
): KeyHolder {
  const holder = holderOf(registry, by, momentOf(here));
  if (holder?.key.kind !== "user") {
    throw new AccessDeniedError("Only a person can do this, in a browser.");
  }
  return holder;
}

export function requireAdmin(
  registry: Registry,
  by: KeyId,
  here: Pick<Here, "workspace" | "now" | "sso">,
): KeyHolder {
  const holder = requirePerson(registry, by, here);
  if (!holder.admin) {
    throw new AccessDeniedError("Only an admin can do this.");
  }
  return holder;
}

/** One of your own keys here, and for an admin any key here. */
export function findKey(
  registry: Registry,
  { person, admin }: KeyHolder,
  id: KeyId,
  { workspace }: Pick<Here, "workspace">,
): AccessKey {
  const key = entryOf(registry.keys, id);
  if (
    !key ||
    key.workspace !== workspace ||
    (key.person !== person.id && !admin)
  ) {
    throw new Error("There is no such key.");
  }
  return key;
}

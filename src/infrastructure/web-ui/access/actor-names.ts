import type { ActorRef } from "../../../model/index.ts";
import { meNow } from "./session.ts";

/** What a key is, in the words of a list of keys. */
export const KEY_KINDS: Readonly<Record<ActorRef["kind"], string>> = {
  user: "Browser",
  cli: "Command line",
  client: "Program",
  controller: "Controller",
  agent: "Agent role",
};

/**
 * For example `Sam (Command line "laptop")`. The name that a command gave with `--agent` is shown
 * as not checked, because anybody can give any name.
 */
export function describeActor(
  { name, kind, keyId, says }: ActorRef,
  keyNames: Readonly<Record<string, string>> = {},
): string {
  const key = keyNames[keyId];
  return `${name} (${KEY_KINDS[kind]}${key && kind !== "agent" ? ` "${key}"` : ""}${says ? `, says it is "${says}", not checked` : ""})`;
}

/** Who did something, to start a sentence with. What was saved before the login has no name. */
export function subjectOf(actor: ActorRef | undefined): string {
  const me = meNow();
  if (!actor) return me ? "Somebody" : "You";
  return me?.id === actor.actorId ? "You" : actor.name;
}

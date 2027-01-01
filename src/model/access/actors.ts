/** Who asks for something, and how that is saved. */

/** A person, a role, or the controller, in every workspace of this machine. */
export type ActorId = string;
export type KeyId = string;

/**
 * What a key is for. `user` is the browser of a person, `client` a program of their own, and
 * `controller` what runs the built-in agents.
 */
export type KeyKind = "user" | "cli" | "client" | "controller";

/** The kind of the key, or `agent` for a role that the controller speaks for. */
export type ActorKind = KeyKind | "agent";

/**
 * Who did something. Atelier takes it from the key and never from what a client says. It is
 * information for the reader and no proof, because it is saved in the workspace.
 */
export interface ActorRef {
  readonly actorId: ActorId;
  readonly name: string;
  readonly kind: ActorKind;
  /** The role, for the kind `agent`. */
  readonly role?: string;
  /** For a role, the key of its controller. */
  readonly keyId: KeyId;
  /** The name that a command gave with `--agent`. Nobody checked it. */
  readonly says?: string;
}

/** Who made something, and who changed it last. Missing if nobody was signed in then. */
export interface Authored {
  readonly createdBy?: ActorRef;
  readonly updatedBy?: ActorRef;
}

/** Whoever changes something now. `before` is null if it is new. */
export function authoredBy(
  actor: ActorRef | undefined,
  before: Authored | null | undefined,
): Authored {
  const createdBy = before ? before.createdBy : actor;
  return {
    ...(createdBy ? { createdBy } : {}),
    ...(actor ? { updatedBy: actor } : {}),
  };
}

/** The same person or role. They can have another key by now, and it has to be of the same kind. */
export const isSameActor = (a: ActorRef, b: ActorRef): boolean =>
  a.actorId === b.actorId && a.kind === b.kind;

/** Whether a person said it themselves. With every other key, an agent can have written it. */
export const isPerson = ({ kind }: Pick<ActorRef, "kind">): boolean =>
  kind === "user";

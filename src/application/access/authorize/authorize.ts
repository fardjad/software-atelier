/** Finds out who sent a request, and what they may do. */
import {
  type ActorRef,
  type Addition,
  type Asker,
  accessIn,
  actorOfKey,
  askerOf,
  confirmedCatalog,
  entryOf,
  findHolder,
  type InitiativeName,
  isOver,
  type KeyHolder,
  type KeyId,
  meets,
  type Need,
  type Registry,
} from "../../../model/index.ts";
import { momentOf } from "../callers.ts";
import type {
  CurrentSigningKey,
  Here,
  KeyRegistry,
  TokenClaims,
} from "../ports.ts";
import {
  actorIdOfRole,
  actorOfRole,
  type SpeakForRoles,
} from "../speak-for-roles/speak-for-roles.ts";

export interface Caller {
  readonly actor: ActorRef;
  readonly asker: Asker;
  /** For a role, whoever holds the key of its controller. */
  readonly holder: KeyHolder;
  /** What of the extensions counted when the key was checked. */
  readonly confirmed: readonly Addition[];
}

const HOUR_MS = 60 * 60_000;

/** Only the extension that signs people in knows what somebody may do, and it does not say it. */
export class NoAnswerError extends Error {
  override readonly name = "NoAnswerError";
  constructor() {
    super(
      "The extension that signs people in does not say what you may do now. Try again in a moment. If this goes on, tell an admin of this workspace.",
    );
  }
}

export class Authorize {
  readonly #registry: KeyRegistry;
  readonly #signing: CurrentSigningKey;
  readonly #roles: Pick<SpeakForRoles, "permissionsOf">;
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: KeyRegistry;
      readonly signing: CurrentSigningKey;
      readonly roles: Pick<SpeakForRoles, "permissionsOf">;
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#signing = ports.signing;
    this.#roles = ports.roles;
    this.#here = here;
  }

  /** Who holds this key, or null if it does not work here. `address` is where a browser is. */
  async identify(token: string, address?: string): Promise<Caller | null> {
    const registry = await this.#registry.read();
    if (!registry.signingKey) return null;
    const claims = (await this.#signing.current(registry)).readToken(token);
    if (!claims) return null;
    if (claims.kind === "agent") return this.#identifyRole(registry, claims);
    const holder = await this.#holder(registry, claims.id);
    // The registry decides. A token that says something else about its key is not one of ours.
    const actor = actorOfKey(registry, claims.id);
    if (
      !holder ||
      !actor ||
      holder.person.id !== claims.actorId ||
      holder.key.kind !== claims.kind
    ) {
      return null;
    }
    // The key works also if this cannot be saved now. The next request tries again.
    await this.#rememberUse(holder, address, this.#here.now()).catch(() => {});
    return {
      actor,
      asker: askerOf(holder),
      holder,
      confirmed: this.#confirmed(registry),
    };
  }

  /** The registry does not list the token of a role, so the token itself says when it ends. */
  async #identifyRole(
    registry: Registry,
    { role, actorId, name, expiresAt }: TokenClaims,
  ): Promise<Caller | null> {
    if (!role || actorId !== actorIdOfRole(role.id)) return null;
    if (isOver(expiresAt, this.#here.now())) return null;
    const holder = await this.#holder(registry, role.controllerKeyId);
    if (holder?.key.kind !== "controller") return null;
    const { counts } = await this.#roles.permissionsOf(
      role.initiative,
      role.id,
    );
    return {
      actor: actorOfRole({ id: role.id, name }, holder.key.id),
      asker: {
        kind: "agent",
        permissions: counts,
        initiative: role.initiative,
      },
      holder,
      confirmed: this.#confirmed(registry),
    };
  }

  allows(
    caller: Caller | undefined,
    need: Need,
    initiative?: InitiativeName,
  ): boolean {
    const catalog = confirmedCatalog(
      this.#here.permissions(),
      caller?.confirmed ?? [],
    );
    return meets(catalog, caller?.asker, need, initiative);
  }

  /** Null if the key does not work. Throws if nobody can say it now. */
  async #holder(registry: Registry, id: KeyId): Promise<KeyHolder | null> {
    const person = entryOf(registry.keys, id)?.person;
    if (person) await this.#here.sso?.refresh(registry, [person]);
    const holder = findHolder(registry, id, momentOf(this.#here));
    if (holder === "no-answer") throw new NoAnswerError();
    return holder;
  }

  #confirmed(registry: Registry): readonly Addition[] {
    return accessIn(registry, this.#here.workspace).confirmed;
  }

  /** Once an hour is enough to tell whether a key is still in use. */
  async #rememberUse(
    { key }: KeyHolder,
    address: string | undefined,
    now: Date,
  ) {
    const isRecent =
      key.lastUsedAt !== undefined &&
      now.getTime() - Date.parse(key.lastUsedAt) < HOUR_MS;
    const at = key.kind === "user" ? address : undefined;
    if (isRecent && (!at || key.addresses?.includes(at))) return;
    await this.#registry.change((registry) => {
      const latest = entryOf(registry.keys, key.id);
      if (!latest) return [registry, undefined];
      const addresses = [
        ...new Set([...(latest.addresses ?? []), ...(at ? [at] : [])]),
      ];
      const used = {
        ...latest,
        lastUsedAt: now.toISOString(),
        ...(addresses.length > 0 ? { addresses } : {}),
      };
      return [
        { ...registry, keys: { ...registry.keys, [key.id]: used } },
        undefined,
      ];
    });
  }
}

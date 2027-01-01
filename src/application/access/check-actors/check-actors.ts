/**
 * Says whether what somebody did earlier still counts, such as work that waits for an agent, or a
 * comment that approves something. A key that ran out or was logged out makes no difference. One
 * that somebody ended does, because then nobody knows who used it.
 */
import {
  type ActorId,
  type ActorRef,
  askerOf,
  backerOf,
  type InitiativeName,
  type KeyHolder,
  type KeyId,
  meets,
  type PermissionCatalog,
  type PermissionName,
} from "../../../model/index.ts";
import { everybodyIn, momentOf, peopleBehind } from "../callers.ts";
import { catalogIn } from "../counting.ts";
import type { Here, KeyRegistry } from "../ports.ts";
import type { SpeakForRoles } from "../speak-for-roles/speak-for-roles.ts";

export class CheckActors {
  readonly #registry: Pick<KeyRegistry, "read">;
  readonly #roles: Pick<SpeakForRoles, "permissionsOf">;
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: Pick<KeyRegistry, "read">;
      readonly roles: Pick<SpeakForRoles, "permissionsOf">;
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#roles = ports.roles;
    this.#here = here;
  }

  /**
   * Whether somebody may still do something. A role also needs an admin behind its controller.
   * `no-answer` if only the extension that signs people in knows, and does not say it.
   */
  async stillMay(
    actor: ActorRef,
    permission: PermissionName,
    initiative: InitiativeName,
  ): Promise<boolean | "no-answer"> {
    const registry = await this.#registry.read();
    await this.#here.sso?.refresh(registry, peopleBehind(registry, [actor]));
    const backer = backerOf(registry, actor, momentOf(this.#here));
    if (backer === "no-answer") return backer;
    if (actor.kind !== "agent") {
      const catalog = catalogIn(registry, this.#here);
      return covered(catalog, backer, permission, initiative);
    }
    if (!actor.role || !backer) return false;
    const found = await this.#roles
      .permissionsOf(initiative, actor.role)
      // The role is gone, for example with its Playbook.
      .catch(() => null);
    return found?.counts.has(permission) ?? false;
  }

  /**
   * Who of these people may still do something. A role never speaks for a person, so it is always
   * false for one, and so is somebody about whom nobody knows it now.
   */
  async whoStillMay(
    permission: PermissionName,
    initiative: InitiativeName,
  ): Promise<(actor: ActorRef) => boolean> {
    const registry = await this.#registry.read();
    await this.#here.sso?.refresh(registry, everybodyIn(registry, this.#here));
    const catalog = catalogIn(registry, this.#here);
    const moment = momentOf(this.#here);
    return (actor) => {
      if (actor.kind === "agent") return false;
      const backer = backerOf(registry, actor, moment);
      return (
        backer !== "no-answer" &&
        covered(catalog, backer, permission, initiative)
      );
    };
  }

  /** Whether nobody ended the key of somebody who still has access here. */
  async whoIsTrusted(): Promise<(actor: ActorRef) => boolean> {
    const registry = await this.#registry.read();
    await this.#here.sso?.refresh(registry, everybodyIn(registry, this.#here));
    const moment = momentOf(this.#here);
    return (actor) => backerOf(registry, actor, moment) !== null;
  }

  /** Who runs the web app, once they signed in with a link that it printed. */
  async self(): Promise<ActorId | undefined> {
    return (await this.#registry.read()).self;
  }

  /** What people called these keys. One that the registry of this machine does not know has no name. */
  async namesOfKeys(
    ids: readonly KeyId[],
  ): Promise<Readonly<Record<KeyId, string>>> {
    if (ids.length === 0) return {};
    const { keys } = await this.#registry.read();
    return Object.fromEntries(
      ids.flatMap((id) => {
        const key = keys[id];
        return key ? [[id, key.name]] : [];
      }),
    );
  }
}

const covered = (
  catalog: PermissionCatalog,
  backer: KeyHolder | null,
  permission: PermissionName,
  initiative: InitiativeName,
): boolean =>
  backer !== null && meets(catalog, askerOf(backer), permission, initiative);

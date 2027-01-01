/**
 * What the controller does for the roles that it runs. It exchanges its own key for a short token
 * of one role, and asks before each shell command whether the role may have a shell now.
 */
import {
  type ActorRef,
  accessIn,
  allowChange,
  allowedFor,
  askerOf,
  changeAccess,
  holderOf,
  type InitiativeName,
  isAmong,
  type KeyHolder,
  type KeyId,
  type Lists,
  listsOfRole,
  may,
  type PermissionCatalog,
  type PermissionName,
  type Registry,
  type RoleLists,
  type RolePermissions,
  rememberTaken,
  rolePermissions,
  type SetName,
  strongerKeys,
  type Time,
} from "../../../model/index.ts";
import {
  AccessDeniedError,
  everybodyIn,
  momentOf,
  peopleOf,
  requireAdmin,
} from "../callers.ts";
import { catalogIn, startIn } from "../counting.ts";
import type {
  CurrentSigningKey,
  Here,
  KeyRegistry,
  RoleFiles,
  RoleHere,
} from "../ports.ts";

/** The controller asks for a new one before this one ends. */
export const ROLE_TOKEN_LASTS_MS = 15 * 60_000;

/** A key of a CLI because of which the shell of a role is blocked. */
export interface ShellBlock {
  readonly keyId: KeyId;
  readonly keyName: string;
  readonly person: string;
  readonly more: readonly PermissionName[];
}

/** What the permissions of a role depend on, apart from its own lists. */
interface Moment {
  readonly catalog: PermissionCatalog;
  readonly startsWith: readonly SetName[];
}

export class SpeakForRoles {
  readonly #registry: KeyRegistry;
  readonly #signing: CurrentSigningKey;
  readonly #roles: RoleFiles;
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: KeyRegistry;
      readonly signing: CurrentSigningKey;
      readonly roles: RoleFiles;
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#signing = ports.signing;
    this.#roles = ports.roles;
    this.#here = here;
  }

  /** A token that works only for this role, in this initiative, and while the controller key does. */
  async issueToken(
    by: KeyId,
    initiative: InitiativeName,
    roleId: string,
  ): Promise<{ readonly token: string; readonly expiresAt: Time }> {
    const registry = await this.#registry.read();
    const now = this.#here.now();
    await this.#here.sso?.refresh(registry, peopleOf(registry, [by]));
    if (!controllerOf(registry, by, this.#here)) {
      throw new AccessDeniedError("Only the controller can do this.");
    }
    const role = await this.#find(initiative, roleId);
    const expiresAt = new Date(
      now.getTime() + ROLE_TOKEN_LASTS_MS,
    ).toISOString();
    const token = (await this.#signing.current(registry)).signToken({
      id: crypto.randomUUID(),
      actorId: actorIdOfRole(role.id),
      name: role.name,
      kind: "agent",
      createdAt: now.toISOString(),
      expiresAt,
      role: { id: role.id, initiative, controllerKeyId: by },
    });
    return { token, expiresAt };
  }

  /** Who a role is, for what the web app saves for it. */
  async actorOf(
    controllerKeyId: KeyId,
    initiative: InitiativeName,
    roleId: string,
  ): Promise<ActorRef> {
    return actorOfRole(await this.#find(initiative, roleId), controllerKeyId);
  }

  /**
   * What a role may do now, and what waits for an admin. What its file takes away is saved here,
   * so that it still counts after it disappears from the file.
   */
  async permissionsOf(
    initiative: InitiativeName,
    roleId: string,
  ): Promise<RolePermissions & { readonly lists: Lists }> {
    const role = await this.#find(initiative, roleId);
    const registry = await this.#registry.read();
    const look = (
      { lists }: RoleHere,
      allowed: RoleLists,
      { catalog, startsWith }: Moment,
    ) => {
      const remembered = rememberTaken(catalog, lists, allowed, startsWith);
      return {
        remembered,
        permissions: {
          ...rolePermissions(catalog, lists, remembered, startsWith),
          lists: listsOfRole(lists, startsWith),
        },
      };
    };
    const allowed = this.#allowed(registry, initiative, roleId);
    let found = look(role, allowed, this.#momentIn(registry, role));
    if (!Bun.deepEquals(found.remembered, allowed)) {
      await this.#change(initiative, roleId, (latest, allowed, now) => {
        found = look(latest, allowed, now);
        return found.remembered;
      });
    }
    return found.permissions;
  }

  /**
   * An admin allows what the file of a role adds. `seen` is what they were shown, because the
   * file can have changed since then.
   */
  async allowWaiting(
    by: KeyId,
    initiative: InitiativeName,
    roleId: string,
    seen: readonly PermissionName[],
  ): Promise<void> {
    await this.#change(
      initiative,
      roleId,
      ({ lists }, allowed, { catalog, startsWith }) => {
        const { waiting } = rolePermissions(
          catalog,
          lists,
          allowed,
          startsWith,
        );
        if (waiting.some((permission) => !seen.includes(permission))) {
          throw new Error(
            "The role asks for more now than what you saw. Look at it again.",
          );
        }
        return lists;
      },
      by,
    );
  }

  /**
   * An admin changes what a role may do, which also allows it. What else waits goes on waiting.
   * `seen` are the lists that they changed. Null goes back to what the Playbook names.
   */
  async changeLists(
    by: KeyId,
    initiative: InitiativeName,
    roleId: string,
    seen: Lists,
    next: Lists | null,
  ): Promise<void> {
    const after: RoleLists = next ?? {};
    await this.#change(
      initiative,
      roleId,
      async (role, allowed, { catalog, startsWith }) => {
        if (!Bun.deepEquals(listsOfRole(role.lists, startsWith), seen)) {
          throw new Error(
            "What the role may do changed in the meantime. Look at it again.",
          );
        }
        await this.#roles.save(initiative, roleId, after);
        return allowChange(catalog, role.lists, after, allowed, startsWith);
      },
      by,
    );
  }

  /** Empty if the role may use its shell. Asked before each command, so every change counts. */
  async shellBlocks(
    initiative: InitiativeName,
    roleId: string,
  ): Promise<readonly ShellBlock[]> {
    const { counts } = await this.permissionsOf(initiative, roleId);
    const registry = await this.#registry.read();
    const catalog = catalogIn(registry, this.#here);
    await this.#here.sso?.refresh(registry, everybodyIn(registry, this.#here));
    const holders = adminClis(registry, this.#here);
    const stronger = strongerKeys(
      counts,
      holders.map((holder) => ({
        keyId: holder.key.id,
        permissions: new Set(
          catalog.permissions
            .map(({ name }) => name)
            .filter((name) => may(catalog, askerOf(holder), name)),
        ),
      })),
    );
    return stronger.flatMap(({ keyId, more }) => {
      const holder = holders.find(({ key }) => key.id === keyId);
      return holder
        ? [
            {
              keyId,
              keyName: holder.key.name,
              person: holder.person.name,
              more,
            },
          ]
        : [];
    });
  }

  async #find(initiative: InitiativeName, roleId: string): Promise<RoleHere> {
    const role = await this.#roles.find(initiative, roleId);
    if (!role) throw new Error(`There is no role "${roleId}".`);
    return role;
  }

  #allowed(registry: Registry, initiative: InitiativeName, roleId: string) {
    return allowedFor(
      accessIn(registry, this.#here.workspace),
      initiative,
      roleId,
    );
  }

  #momentIn(registry: Registry, role: RoleHere): Moment {
    return {
      catalog: catalogIn(registry, this.#here),
      startsWith: startIn(registry, this.#here, role),
    };
  }

  /**
   * It reads the file of the role only once nobody else changes what is allowed. What it read
   * before could be from before an admin gave something back, and would take that away again.
   */
  #change(
    initiative: InitiativeName,
    roleId: string,
    change: (
      role: RoleHere,
      allowed: RoleLists,
      now: Moment,
    ) => RoleLists | Promise<RoleLists>,
    /** The admin who does it. Missing if it follows from the file of the role. */
    by?: KeyId,
  ): Promise<void> {
    return this.#registry.change(async (registry) => {
      if (by) requireAdmin(registry, by, this.#here);
      const role = await this.#find(initiative, roleId);
      const next = await change(
        role,
        this.#allowed(registry, initiative, roleId),
        this.#momentIn(registry, role),
      );
      return [
        changeAccess(registry, this.#here.workspace, ({ allowed }) => {
          const name =
            Object.keys(allowed).find((n) => isAmong(n, [initiative])) ??
            initiative;
          return {
            allowed: {
              ...allowed,
              [name]: { ...allowed[name], [role.id]: next },
            },
          };
        }),
        undefined,
        by === undefined
          ? undefined
          : {
              by,
              action: `Changed what the role ${role.name} may do`,
              workspace: this.#here.workspace,
            },
      ];
    });
  }
}

/** Who did it if a role did. The key is the one of its controller. */
export const actorOfRole = (
  { id, name }: Pick<RoleHere, "id" | "name">,
  controllerKeyId: KeyId,
): ActorRef => ({
  actorId: actorIdOfRole(id),
  name,
  kind: "agent",
  role: id,
  keyId: controllerKeyId,
});

/** Never the id of a person, which is a random one. */
export const actorIdOfRole = (roleId: string): string => `role:${roleId}`;

/** Null unless this is the key of a controller that still works. */
function controllerOf(
  registry: Registry,
  id: KeyId,
  here: Here,
): KeyHolder | null {
  const holder = holderOf(registry, id, momentOf(here));
  return holder?.key.kind === "controller" ? holder : null;
}

/** Also keys for another machine, because nobody can tell where a key is saved. */
const adminClis = (registry: Registry, here: Here): readonly KeyHolder[] => {
  const moment = momentOf(here);
  return Object.keys(registry.keys).flatMap((id) => {
    const holder = holderOf(registry, id, moment);
    return holder?.admin && holder.key.kind === "cli" ? [holder] : [];
  });
};

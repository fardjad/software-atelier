/**
 * Shows an admin who gets what an extension adds, before anybody has it. Whoever the admin leaves
 * out gets it on their block list, so that no set brings it back later.
 */
import {
  type AccessKey,
  type ActorId,
  type Addition,
  accessIn,
  allowedFor,
  askerOf,
  changeAccess,
  confirmedCatalog,
  confirmedStart,
  entryOf,
  holderOf,
  type InitiativeName,
  type KeyId,
  type Lists,
  may,
  type PermissionCatalog,
  type PermissionName,
  permissionsOf,
  type Registry,
  rolePermissions,
  standingOf,
  strongerKeys,
  waitingAdditions,
} from "../../../model/index.ts";
import { everybodyIn, momentOf, requireAdmin } from "../callers.ts";
import { catalogIn } from "../counting.ts";
import { hashOf } from "../new-key.ts";
import type {
  Here,
  InitiativeRoles,
  KeyRegistry,
  RoleFiles,
  RoleHere,
} from "../ports.ts";

interface RoleRef {
  /** Names the role together with its initiative. */
  readonly ref: string;
  readonly name: string;
  readonly initiative: string;
}

export type Gainer =
  | {
      readonly kind: "person";
      readonly ref: string;
      readonly name: string;
      /** Then it is about their keys that are not of a browser. */
      readonly isAdmin: boolean;
    }
  | {
      readonly kind: "key";
      readonly ref: string;
      readonly name: string;
      readonly person: string;
      /** Without the person, the key does not get it either. */
      readonly personRef: string;
      /** If it gets this and a role does not, the shell of that role is blocked. */
      readonly blocksShells: boolean;
    }
  | ({ readonly kind: "role"; readonly hasShell: boolean } & RoleRef);

/** A permission that somebody gets with the extension. */
export interface NewPermission {
  readonly name: PermissionName;
  readonly description: string;
  readonly gainers: readonly Gainer[];
  /** Roles whose shell works now, and that do not have the permission. */
  readonly shells: readonly RoleRef[];
}

export interface NewPermissions {
  /** Changes with everything that is shown, so that nobody confirms something else. */
  readonly version: string;
  readonly permissions: readonly NewPermission[];
}

export interface LeftOut {
  readonly permission: PermissionName;
  readonly ref: string;
}

type RoleIn = InitiativeRoles["roles"][number] &
  RoleRef & { readonly local: InitiativeName };

interface Found extends NewPermissions {
  readonly additions: readonly Addition[];
  readonly roles: readonly RoleIn[];
}

export class ConfirmAdditions {
  readonly #registry: KeyRegistry;
  readonly #roles: RoleFiles;
  readonly #here: Here;

  constructor(
    ports: { readonly registry: KeyRegistry; readonly roles: RoleFiles },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#roles = ports.roles;
    this.#here = here;
  }

  /** Null if nothing waits. */
  async look(by: KeyId): Promise<NewPermissions | null> {
    const registry = await this.#registry.read();
    await this.#here.sso?.refresh(registry, everybodyIn(registry, this.#here));
    requireAdmin(registry, by, this.#here);
    const found = await this.#find(registry);
    return found && { version: found.version, permissions: found.permissions };
  }

  /** The permissions and sets that count now. */
  async catalog(): Promise<PermissionCatalog> {
    return catalogIn(await this.#registry.read(), this.#here);
  }

  async confirm(
    by: KeyId,
    version: string,
    leftOut: readonly LeftOut[],
  ): Promise<void> {
    const before = await this.#registry.read();
    await this.#here.sso?.refresh(before, everybodyIn(before, this.#here));
    await this.#registry.change(async (registry) => {
      requireAdmin(registry, by, this.#here);
      const found = await this.#find(registry);
      if (found?.version !== version) {
        throw new Error(
          "Something changed since you looked at this. Look at it again.",
        );
      }
      const blocksFor = (ref: string) =>
        leftOut.filter((l) => l.ref === ref).map((l) => l.permission);
      // If one of these files cannot be saved, nothing is confirmed and nobody gets anything.
      for (const { ref, id, local, lists } of found.roles) {
        const blocks = blocksFor(ref);
        if (blocks.length === 0) continue;
        await this.#roles.save(local, id, {
          ...lists,
          block: [...new Set([...(lists.block ?? []), ...blocks])],
        });
      }
      const blocked = changeAccess(
        registry,
        this.#here.workspace,
        ({ rights, confirmed }) => ({
          rights: Object.fromEntries(
            Object.entries(rights).map(([id, own]) => [
              id,
              withBlocks(own, blocksFor(personRef(id))),
            ]),
          ),
          confirmed: [...confirmed, ...found.additions],
        }),
      );
      const keys = Object.fromEntries(
        Object.entries(registry.keys).map(([id, key]) => [
          id,
          key.limits
            ? { ...key, limits: withBlocks(key.limits, blocksFor(keyRef(id))) }
            : key,
        ]),
      );
      const names = found.permissions.map(({ name }) => name).join(", ");
      return [
        { ...blocked, keys },
        undefined,
        {
          by,
          action: `Confirmed who gets what extensions add: ${names}`,
          workspace: this.#here.workspace,
        },
      ];
    });
  }

  async #find(registry: Registry): Promise<Found | null> {
    const all = this.#here.permissions();
    const access = accessIn(registry, this.#here.workspace);
    const roles = (await this.#roles.all()).flatMap(
      ({ initiative: local, title, roles }) =>
        roles.map((role) => ({
          ...role,
          local,
          initiative: title,
          ref: `role:${local}:${role.id}`,
        })),
    );
    const additions = waitingAdditions(all, roles, access.confirmed);
    if (additions.length === 0) return null;

    const before = new Moment(all, registry, this.#here, access.confirmed);
    const after = new Moment(all, registry, this.#here, [
      ...access.confirmed,
      ...additions,
    ]);
    const shells = roles.filter(
      (role) => role.hasShell && before.shellWorks(role),
    );
    const gains = gainersOf(
      registry,
      this.#here,
      before,
      after,
      roles,
      new Set(shells.map(({ ref }) => ref)),
    );
    const permissions = all.permissions.flatMap(({ name, description }) => {
      const gainers = gains
        .filter(({ gained }) => gained.has(name))
        .map(({ gainer }) => gainer);
      const isNew = additions.some(
        (a) => "permission" in a && a.permission === name,
      );
      if (gainers.length === 0 && !isNew) return [];
      return [
        {
          name,
          description,
          gainers,
          shells: shells
            .filter((role) => !after.ofRole(role).has(name))
            .map(({ ref, name: roleName, initiative }) => ({
              ref,
              name: roleName,
              initiative,
            })),
        },
      ];
    });
    return {
      version: hashOf(JSON.stringify([additions, permissions])),
      permissions,
      additions,
      roles,
    };
  }
}

const personRef = (id: ActorId) => `person:${id}`;
const keyRef = (id: KeyId) => `key:${id}`;

const withBlocks = <L extends { readonly lists: Lists }>(
  limits: L,
  blocks: readonly PermissionName[],
): L =>
  blocks.length === 0
    ? limits
    : {
        ...limits,
        lists: {
          ...limits.lists,
          block: [...new Set([...limits.lists.block, ...blocks])],
        },
      };

/** What everybody may do while only these additions count. */
class Moment {
  readonly catalog: PermissionCatalog;
  readonly #confirmed: readonly Addition[];
  readonly #registry: Registry;
  readonly #here: Here;

  constructor(
    all: PermissionCatalog,
    registry: Registry,
    here: Here,
    confirmed: readonly Addition[],
  ) {
    this.catalog = confirmedCatalog(all, confirmed);
    this.#confirmed = confirmed;
    this.#registry = registry;
    this.#here = here;
  }

  /** Also of a person whose key is not limited, or of an admin, whose browser ignores this. */
  ofLists(lists: Lists): ReadonlySet<PermissionName> {
    return permissionsOf(this.catalog, lists);
  }

  ofKey(id: KeyId): ReadonlySet<PermissionName> {
    const holder = this.#holder(id);
    if (!holder) return new Set();
    return new Set(
      this.catalog.permissions
        .map(({ name }) => name)
        .filter((name) => may(this.catalog, askerOf(holder), name)),
    );
  }

  ofRole(role: RoleHere & { readonly local: InitiativeName }) {
    const access = accessIn(this.#registry, this.#here.workspace);
    return rolePermissions(
      this.catalog,
      role.lists,
      allowedFor(access, role.local, role.id),
      confirmedStart(role, this.#confirmed),
    ).counts;
  }

  shellWorks(role: RoleHere & { readonly local: InitiativeName }): boolean {
    const clis = Object.values(this.#registry.keys)
      .filter((key) => key.kind === "cli" && this.#holder(key.id)?.admin)
      .map(({ id }) => ({ keyId: id, permissions: this.ofKey(id) }));
    return strongerKeys(this.ofRole(role), clis).length === 0;
  }

  #holder(id: KeyId) {
    return holderOf(this.#registry, id, momentOf(this.#here));
  }
}

interface Gain {
  readonly gainer: Gainer;
  readonly gained: ReadonlySet<PermissionName>;
}

function gainersOf(
  registry: Registry,
  here: Here,
  before: Moment,
  after: Moment,
  roles: readonly RoleIn[],
  /** The roles whose shell works now. */
  shells: ReadonlySet<string>,
): readonly Gain[] {
  const more = (of: (moment: Moment) => ReadonlySet<PermissionName>) => {
    const had = of(before);
    return new Set([...of(after)].filter((name) => !had.has(name)));
  };
  const { workspace } = here;
  const moment = momentOf(here);
  const keyGain = (key: AccessKey): readonly Gain[] => {
    const holder = holderOf(registry, key.id, moment);
    // The key of a controller has fixed rights, and an admin may do anything in a browser.
    if (!holder || !key.limits || (holder.admin && key.kind === "user")) {
      return [];
    }
    return [
      {
        gainer: {
          kind: "key",
          ref: keyRef(key.id),
          name: key.name,
          person: holder.person.name,
          personRef: personRef(holder.person.id),
          blocksShells: key.kind === "cli" && holder.admin,
        },
        gained: more((then) => then.ofKey(key.id)),
      },
    ];
  };
  return [
    ...Object.keys(accessIn(registry, workspace).rights).flatMap(
      (id): readonly Gain[] => {
        const person = entryOf(registry.people, id);
        const standing = standingOf(registry, id, moment);
        if (!person || !standing || standing === "no-answer") return [];
        const { admin, rights } = standing;
        const gained = more((then) => then.ofLists(rights.lists));
        const gainer = {
          kind: "person" as const,
          ref: personRef(id),
          name: person.name,
          isAdmin: admin,
        };
        const keys = Object.values(registry.keys).filter(
          (key) => key.person === id && key.workspace === workspace,
        );
        return [{ gainer, gained }, ...keys.flatMap(keyGain)];
      },
    ),
    ...roles.map(
      (role): Gain => ({
        gainer: {
          kind: "role",
          ref: role.ref,
          name: role.name,
          initiative: role.initiative,
          hasShell: shells.has(role.ref),
        },
        gained: more((then) => then.ofRole(role)),
      }),
    ),
  ];
}

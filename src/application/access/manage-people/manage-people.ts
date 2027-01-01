/** Who has access to the workspace, and what they may do. Only admins change it. */
import {
  type ActorId,
  accessIn,
  changeAccess,
  dropLinks,
  EVERYTHING,
  endKeys,
  entryOf,
  INVITATION_LASTS_MS,
  isNameTaken,
  isOver,
  isSameName,
  type KeyId,
  type PermissionName,
  type Person,
  READING_AND_COMMENTING,
  type Registry,
  type Rights,
  type SignInLink,
  standingOf,
  withAdmin,
  withoutOldKeys,
} from "../../../model/index.ts";
import {
  everybodyIn,
  momentOf,
  requireAdmin,
  requirePerson,
} from "../callers.ts";
import { cleanName } from "../names.ts";
import { newCode } from "../new-key.ts";
import type { Here, KeyRegistry, RegistryChange } from "../ports.ts";

export interface PersonEntry {
  readonly person: Person;
  readonly admin: boolean;
  /** What an admin saved here, or for somebody who came through an extension what counts now. */
  readonly rights: Rights;
  /** Set for whoever came through the extension that signs people in, and is no admin here. */
  readonly sso?: {
    /** What an admin turned off for them here. */
    readonly block: readonly PermissionName[];
    /** Only `works` says what they may do. */
    readonly access: "works" | "refused" | "no-answer";
  };
  /** From before an extension signed people in, so nothing of them works while it does. */
  readonly isShutOut?: boolean;
}

const NEW_PERSON: Rights = { lists: READING_AND_COMMENTING };

export class ManagePeople {
  readonly #registry: KeyRegistry;
  readonly #here: Here;

  constructor(ports: { readonly registry: KeyRegistry }, here: Here) {
    this.#registry = ports.registry;
    this.#here = here;
  }

  async list(by: KeyId): Promise<readonly PersonEntry[]> {
    const registry = await this.#registry.read();
    await this.#here.sso?.refresh(registry, everybodyIn(registry, this.#here));
    requireAdmin(registry, by, this.#here);
    const { rights } = this.#access(registry);
    return Object.entries(rights).flatMap(([id, theirs]) => {
      const person = entryOf(registry.people, id);
      return person ? [this.#entry(registry, person, theirs)] : [];
    });
  }

  #entry(registry: Registry, person: Person, rights: Rights): PersonEntry {
    const { admins, sso } = this.#access(registry);
    if (admins.includes(person.id)) return { person, admin: true, rights };
    if (!sso) return { person, admin: false, rights };
    if (!this.#cameThroughSso(registry, person.id)) {
      return { person, admin: false, rights, isShutOut: true };
    }
    const { block } = rights.lists;
    const standing = standingOf(registry, person.id, momentOf(this.#here));
    return standing && standing !== "no-answer"
      ? { person, ...standing, sso: { block, access: "works" } }
      : {
          person,
          admin: false,
          rights,
          sso: { block, access: standing ?? "refused" },
        };
  }

  /** Whom this machine knows from other workspaces, and who has no access here. */
  async listOthers(by: KeyId): Promise<readonly Person[]> {
    const registry = await this.#registry.read();
    requireAdmin(registry, by, this.#here);
    const { rights } = this.#access(registry);
    return Object.values(registry.people).filter(
      ({ id }) => !entryOf(rights, id),
    );
  }

  /**
   * The code of a link for somebody who has no access yet: a new person with this name, or one whom
   * this machine knows from another workspace.
   */
  invite(
    by: KeyId,
    who: { readonly name: string } | { readonly person: ActorId },
    rights: Rights = NEW_PERSON,
  ): Promise<string> {
    const { code, hash } = newCode();
    const now = this.#here.now();
    return this.#change(by, (registry) => {
      if (this.#access(registry).sso) {
        throw new Error(
          "An extension signs people in here, so nobody else gets in with a link.",
        );
      }
      checkEnd(rights, now);
      const link: SignInLink = {
        codeHash: hash,
        workspace: this.#here.workspace,
        for: this.#invited(registry, who),
        rights,
        limits: { lists: EVERYTHING },
        madeBy: by,
        needsAdmin: true,
        expiresAt: new Date(now.getTime() + INVITATION_LASTS_MS).toISOString(),
      };
      // Only the last invitation counts. Whoever has an earlier one cannot come back with it.
      const { links } = dropLinks(
        registry,
        typeof link.for === "string"
          ? this.#signsIn(link.for)
          : this.#invites(link.for.name),
      );
      return [
        { ...registry, links: { ...links, [hash]: link } },
        code,
        `Invited ${nameOfInvited(registry, link)}`,
      ];
    });
  }

  /** For an admin, the lists limit only the keys that are not of a browser. */
  setRights(by: KeyId, person: ActorId, rights: Rights): Promise<void> {
    return this.#change(by, (registry) => {
      checkEnd(rights, this.#here.now());
      const { name } = this.#require(registry, person);
      const isAdmin = this.#access(registry).admins.includes(person);
      if (isAdmin && (rights.endsAt || rights.initiatives)) {
        throw new Error(
          "The access of an admin has no end and covers all initiatives. Take away their admin rights first.",
        );
      }
      if (!isAdmin && this.#access(registry).sso) {
        throw new Error(
          "The extension that signs people in says what they may do. You can only turn permissions off here.",
        );
      }
      return [
        this.#withRights(this.#endOld(registry, person), person, rights),
        undefined,
        `Changed what ${name} may do`,
      ];
    });
  }

  /** Takes these permissions away from somebody who came through the extension. */
  block(
    by: KeyId,
    person: ActorId,
    block: readonly PermissionName[],
  ): Promise<void> {
    return this.#change(by, (registry) => {
      const { name } = this.#require(registry, person);
      if (!this.#cameThroughSso(registry, person)) {
        throw new Error("No extension says what this person may do.");
      }
      return [
        this.#withRights(registry, person, { lists: { allow: [], block } }),
        undefined,
        `Changed what ${name} may do`,
      ];
    });
  }

  makeAdmin(by: KeyId, person: ActorId): Promise<void> {
    return this.#change(by, (registry) => {
      const { name } = this.#require(registry, person);
      return [
        withAdmin(this.#endOld(registry, person), this.#here.workspace, person),
        undefined,
        `Made ${name} an admin`,
      ];
    });
  }

  /**
   * Takes away admin rights. What only an admin can have goes with them: the keys of their
   * controllers, and the links that they made and nobody used yet.
   */
  removeAdmin(
    by: KeyId,
    person: ActorId,
    rights: Rights = NEW_PERSON,
  ): Promise<void> {
    return this.#change(by, (registry) => {
      checkEnd(rights, this.#here.now());
      const { name } = this.#require(registry, person);
      const { sso } = this.#access(registry);
      const without = this.#withoutAdmin(registry, person);
      // Then somebody else says what they may do, or nobody does and their keys end.
      if (sso) {
        const none: Rights = {
          lists: { allow: [], block: rights.lists.block },
        };
        const next = this.#withRights(without, person, none);
        return [
          this.#cameThroughSso(registry, person)
            ? next
            : this.#endKeysOf(next, person, () => true),
          undefined,
          `Took away the admin rights of ${name}`,
        ];
      }
      return [
        this.#withRights(without, person, rights),
        undefined,
        `Took away the admin rights of ${name}`,
      ];
    });
  }

  /** Ends the access of somebody. Atelier still knows who they are, and what they did. */
  remove(by: KeyId, person: ActorId): Promise<void> {
    return this.#change(by, (registry) => {
      const { name } = this.#require(registry, person);
      const without = changeAccess(
        this.#withoutAdmin(registry, person),
        this.#here.workspace,
        ({ rights, sso }) => ({
          rights: withoutEntry(rights, person),
          ...(sso
            ? { sso: { ...sso, people: withoutEntry(sso.people, person) } }
            : {}),
        }),
      );
      return [
        dropLinks(
          this.#endKeysOf(without, person, () => true),
          this.#signsIn(person),
        ),
        undefined,
        `Ended the access of ${name}`,
      ];
    });
  }

  /** People can change their own name, and admins every name. */
  async rename(by: KeyId, id: ActorId, name: string): Promise<void> {
    await this.#registry.change((registry) => {
      const caller = requirePerson(registry, by, this.#here);
      if (caller.person.id !== id) requireAdmin(registry, by, this.#here);
      const person = this.#require(registry, id);
      const clean = this.#free(registry, name, id);
      return [
        {
          ...registry,
          people: { ...registry.people, [id]: { ...person, name: clean } },
        },
        undefined,
        this.#did(by, `Changed the name ${person.name} to ${clean}`),
      ];
    });
  }

  #change<T>(
    by: KeyId,
    /** The last part is for the log of changes. */
    apply: (registry: Registry) => readonly [Registry, T, string],
  ): Promise<T> {
    return this.#registry.change((registry) => {
      requireAdmin(registry, by, this.#here);
      const [next, result, action] = apply(registry);
      return [next, result, this.#did(by, action)];
    });
  }

  #did(by: KeyId, action: string): RegistryChange {
    return { by, action, workspace: this.#here.workspace };
  }

  #cameThroughSso(registry: Registry, person: ActorId): boolean {
    const { sso } = this.#access(registry);
    return sso !== undefined && entryOf(sso.people, person) !== undefined;
  }

  #access(registry: Registry) {
    return accessIn(registry, this.#here.workspace);
  }

  #require(registry: Registry, id: ActorId): Person {
    const person = entryOf(registry.people, id);
    if (!person || !entryOf(this.#access(registry).rights, id)) {
      throw new Error("This person has no access to the workspace.");
    }
    return person;
  }

  #free(registry: Registry, name: string, except?: ActorId): string {
    const clean = cleanName(name);
    if (isNameTaken(registry, clean, except)) {
      throw new Error(`There is already somebody called "${clean}".`);
    }
    return clean;
  }

  #invited(
    registry: Registry,
    who: { readonly name: string } | { readonly person: ActorId },
  ): SignInLink["for"] {
    if ("name" in who) return { name: this.#free(registry, who.name) };
    if (!entryOf(registry.people, who.person)) {
      throw new Error("There is no such person.");
    }
    if (entryOf(this.#access(registry).rights, who.person)) {
      throw new Error("This person has access already.");
    }
    return who.person;
  }

  #withRights(registry: Registry, person: ActorId, rights: Rights): Registry {
    return changeAccess(registry, this.#here.workspace, (access) => ({
      rights: { ...access.rights, [person]: rights },
    }));
  }

  #endOld(registry: Registry, person: ActorId): Registry {
    const { workspace, now } = this.#here;
    return withoutOldKeys(registry, workspace, person, now());
  }

  #signsIn(person: ActorId) {
    const { workspace } = this.#here;
    return (link: SignInLink) =>
      link.workspace === workspace && link.for === person;
  }

  #invites(name: string) {
    const { workspace } = this.#here;
    return (link: SignInLink) =>
      link.workspace === workspace &&
      link.madeBy !== "serve" &&
      typeof link.for !== "string" &&
      isSameName(link.for.name, name);
  }

  #withoutAdmin(registry: Registry, person: ActorId): Registry {
    const { workspace } = this.#here;
    const madeByThem = (link: SignInLink) =>
      link.workspace === workspace &&
      entryOf(registry.keys, link.madeBy)?.person === person;
    return changeAccess(
      dropLinks(
        this.#endKeysOf(registry, person, (kind) => kind === "controller"),
        madeByThem,
      ),
      workspace,
      ({ admins }) => ({ admins: admins.filter((id) => id !== person) }),
    );
  }

  #endKeysOf(
    registry: Registry,
    person: ActorId,
    ofKind: (kind: string) => boolean,
  ): Registry {
    return endKeys(
      registry,
      (key) =>
        key.workspace === this.#here.workspace &&
        key.person === person &&
        ofKind(key.kind),
      "admin",
      this.#here.now(),
    );
  }
}

const withoutEntry = <T>(
  entries: Readonly<Record<string, T>>,
  name: string,
): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(entries).filter(([id]) => id !== name));

function checkEnd({ endsAt }: Rights, now: Date): void {
  if (endsAt === undefined) return;
  if (Number.isNaN(Date.parse(endsAt))) {
    throw new Error(`"${endsAt}" is no date.`);
  }
  if (isOver(endsAt, now)) throw new Error("This end is over already.");
}

const nameOfInvited = (registry: Registry, link: SignInLink): string =>
  typeof link.for === "string"
    ? (entryOf(registry.people, link.for)?.name ?? "somebody")
    : link.for.name;

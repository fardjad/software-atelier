/** What a person does with keys in a browser: make, change, and end them. */
import {
  type AccessKey,
  type ActorId,
  CODE_LASTS_MS,
  defaultKeyEnd,
  dropLinks,
  EVERYTHING,
  endKeys,
  entryOf,
  type KeyHolder,
  type KeyId,
  type KeyKind,
  type KeyProblem,
  keyProblem,
  type Limits,
  limitsOfNewKey,
  linkWorks,
  type Registry,
  type Rights,
  type SignInLink,
  standingOf,
  startingLists,
  type Time,
} from "../../../model/index.ts";
import { NoAnswerError } from "../authorize/authorize.ts";
import {
  AccessDeniedError,
  findKey,
  momentOf,
  peopleOf,
  requirePerson,
} from "../callers.ts";
import { catalogIn } from "../counting.ts";
import { cleanName } from "../names.ts";
import { checkedEnd, type IssuedKey, issueKey, newCode } from "../new-key.ts";
import type {
  CurrentSigningKey,
  Here,
  KeyRegistry,
  RegistryChange,
} from "../ports.ts";

export interface KeyEntry {
  readonly key: AccessKey;
  /** Why it does not work any more. */
  readonly problem: KeyProblem | null;
}

/** A link that nobody used yet. Its code is not known any more. */
export interface OpenLink {
  readonly id: string;
  /** Whom it signs in. */
  readonly person: string;
  readonly isInvitation: boolean;
  /** Null for one that `serve` made. */
  readonly madeBy: string | null;
  readonly expiresAt: Time;
}

export class ManageKeys {
  readonly #registry: KeyRegistry;
  readonly #signing: CurrentSigningKey;
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: KeyRegistry;
      readonly signing: CurrentSigningKey;
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#signing = ports.signing;
    this.#here = here;
  }

  /** Your own keys of this workspace, and for an admin those of everybody. */
  async list(by: KeyId): Promise<readonly KeyEntry[]> {
    const registry = await this.#registry.read();
    const { person, admin } = requirePerson(registry, by, this.#here);
    const { workspace } = this.#here;
    const now = this.#here.now();
    const signingKey = registry.signingKey?.publicKey ?? "";
    return Object.values(registry.keys)
      .filter((k) => k.workspace === workspace)
      .filter((k) => admin || k.person === person.id)
      .map((key) => ({
        key,
        problem: keyProblem(key, { workspace, signingKey, now }),
      }));
  }

  /** Makes a key for a CLI, a program, or a controller. A browser gets its key from a link. */
  make(
    by: KeyId,
    wanted: {
      readonly kind: Exclude<KeyKind, "user">;
      readonly name: string;
      readonly person?: ActorId;
      readonly limits?: Limits;
      readonly expiresAt?: Time;
    },
  ): Promise<IssuedKey> {
    const now = this.#here.now();
    return this.#registry.change(async (registry) => {
      const maker = requirePerson(registry, by, this.#here);
      const { kind } = wanted;
      const isController = kind === "controller";
      if (isController && !maker.admin) {
        throw new AccessDeniedError(
          "Only an admin can make a key for a controller.",
        );
      }
      const owner = this.#owner(registry, maker, wanted.person);
      const { person, rights } = owner;
      if (isController && !owner.admin) {
        throw new Error("A key for a controller has to belong to an admin.");
      }
      return issueKey(
        registry,
        person,
        {
          name: cleanName(wanted.name),
          kind,
          workspace: this.#here.workspace,
          ...(isController
            ? {}
            : {
                limits: this.#within(
                  registry,
                  maker,
                  wanted.limits ?? { lists: startingLists(kind) },
                ),
              }),
          madeBy: by,
          expiresAt: checkedEnd(
            wanted.expiresAt ?? defaultKeyEnd(now),
            rights,
            now,
            maker.key,
          ),
        },
        await this.#signing.current(registry),
        now,
        {
          by,
          action: `Made the key "${cleanName(wanted.name)}" for ${person.name}`,
        },
      );
    });
  }

  /** The code of a link for another browser, of yourself or for an admin of anybody. */
  makeLink(
    by: KeyId,
    wanted: {
      readonly person?: ActorId;
      readonly limits?: Limits;
      readonly keyExpiresAt?: Time;
    } = {},
  ): Promise<string> {
    const { code, hash } = newCode();
    const now = this.#here.now();
    return this.#registry.change((registry) => {
      const maker = requirePerson(registry, by, this.#here);
      const { person, rights } = this.#owner(registry, maker, wanted.person);
      const link: SignInLink = {
        codeHash: hash,
        workspace: this.#here.workspace,
        for: person.id,
        limits: this.#within(
          registry,
          maker,
          wanted.limits ?? { lists: EVERYTHING },
        ),
        ...this.#endOfLinked(wanted.keyExpiresAt, maker.key, rights),
        madeBy: by,
        ...(person.id === maker.person.id ? {} : { needsAdmin: true }),
        expiresAt: new Date(now.getTime() + CODE_LASTS_MS).toISOString(),
      };
      return [
        { ...registry, links: { ...registry.links, [hash]: link } },
        code,
        this.#did(by, `Made a link that signs in ${person.name}`),
      ];
    });
  }

  /** The links that still work: those that you made or that sign you in, and for an admin all. */
  async listLinks(by: KeyId): Promise<readonly OpenLink[]> {
    const registry = await this.#registry.read();
    const makers = Object.values(registry.links).map(({ madeBy }) => madeBy);
    await this.#here.sso?.refresh(registry, peopleOf(registry, makers));
    const maker = requirePerson(registry, by, this.#here);
    return this.#openLinks(registry, maker).map(({ link, person }) => ({
      id: link.codeHash,
      person: personOfLink(registry, link),
      isInvitation: link.rights !== undefined,
      madeBy: person?.name ?? null,
      expiresAt: link.expiresAt,
    }));
  }

  async endLink(by: KeyId, id: string): Promise<void> {
    await this.#registry.change((registry) => {
      const maker = requirePerson(registry, by, this.#here);
      const found = this.#openLinks(registry, maker).find(
        ({ link }) => link.codeHash === id,
      );
      if (!found) throw new Error("This link does not work any more.");
      return [
        dropLinks(registry, (l) => l.codeHash === id),
        undefined,
        this.#did(
          by,
          `Ended a link that signs in ${personOfLink(registry, found.link)}`,
        ),
      ];
    });
  }

  #openLinks(registry: Registry, { person, admin }: KeyHolder) {
    const moment = momentOf(this.#here);
    return Object.values(registry.links)
      .filter((link) => linkWorks(registry, link, moment))
      .map((link) => ({
        link,
        person: entryOf(
          registry.people,
          entryOf(registry.keys, link.madeBy)?.person ?? "",
        ),
      }))
      .filter(
        ({ link, person: maker }) =>
          admin || maker?.id === person.id || link.for === person.id,
      );
  }

  /** Changes what a key may do. The key itself stays the same. */
  async change(
    by: KeyId,
    id: KeyId,
    change: { readonly name?: string; readonly limits?: Limits },
  ): Promise<void> {
    await this.#registry.change((registry) => {
      const maker = requirePerson(registry, by, this.#here);
      const key = findKey(registry, maker, id, this.#here);
      if (change.limits && key.kind === "controller") {
        throw new Error("What the key of a controller may do is fixed.");
      }
      const next: AccessKey = {
        ...key,
        ...(change.name === undefined ? {} : { name: cleanName(change.name) }),
        ...(change.limits
          ? { limits: this.#within(registry, maker, change.limits) }
          : {}),
      };
      return [
        { ...registry, keys: { ...registry.keys, [id]: next } },
        undefined,
        this.#did(by, `Changed ${describeKey(registry, next)}`),
      ];
    });
  }

  /**
   * Ends a key that somebody else may have. One that does not work any more can be ended too, and
   * then its waiting work waits for somebody to send it again.
   */
  end(by: KeyId, id: KeyId): Promise<void> {
    return this.#end(by, (registry, maker) => {
      const found = findKey(registry, maker, id, this.#here);
      return {
        which: (key) => key.id === found.id,
        action: `Ended ${describeKey(registry, found)}`,
      };
    });
  }

  /** Ends all keys of a person here, and with them the links that they made. */
  endAll(
    by: KeyId,
    options: { readonly person?: ActorId; readonly exceptThis?: boolean } = {},
  ): Promise<void> {
    return this.#end(by, (registry, maker) => {
      const { person } = this.#owner(registry, maker, options.person);
      return {
        // With one, somebody else could still get a key.
        links: (link) =>
          link.workspace === this.#here.workspace && link.for === person.id,
        which: (key) =>
          key.workspace === this.#here.workspace &&
          key.person === person.id &&
          !(options.exceptThis && key.id === by),
        action: `Ended all ${options.exceptThis ? "other " : ""}keys of ${person.name}`,
      };
    });
  }

  /** Signs out with the key itself. Work that it sent does not wait because of this. */
  async logout(id: KeyId): Promise<void> {
    await this.#registry.change((registry) => [
      endKeys(registry, (k) => k.id === id, "logout", this.#here.now()),
      undefined,
      this.#did(id, "Signed out"),
    ]);
  }

  async #end(
    by: KeyId,
    choose: (
      registry: Registry,
      maker: KeyHolder,
    ) => {
      readonly which: (key: AccessKey) => boolean;
      readonly links?: (link: SignInLink) => boolean;
      readonly action: string;
    },
  ): Promise<void> {
    await this.#registry.change((registry) => {
      const maker = requirePerson(registry, by, this.#here);
      const { which, links = () => false, action } = choose(registry, maker);
      const now = this.#here.now();
      const own = (key: AccessKey) => key.person === maker.person.id;
      const mine = endKeys(registry, (k) => which(k) && own(k), "person", now);
      return [
        dropLinks(
          endKeys(mine, (k) => which(k) && !own(k), "admin", now),
          links,
        ),
        undefined,
        this.#did(by, action),
      ];
    });
  }

  /** Nothing if the key of the other browser lasts as long as any other. */
  #endOfLinked(wanted: Time | undefined, maker: AccessKey, rights: Rights) {
    const now = this.#here.now();
    const longest = defaultKeyEnd(now);
    const end = checkedEnd(wanted ?? longest, rights, now, maker);
    return wanted === undefined && end === longest ? {} : { keyExpiresAt: end };
  }

  #did(by: KeyId, action: string): RegistryChange {
    return { by, action, workspace: this.#here.workspace };
  }

  #within(registry: Registry, maker: KeyHolder, wanted: Limits): Limits {
    const { admin, key } = maker;
    if (!key.limits) throw new AccessDeniedError("This key has no limits.");
    return limitsOfNewKey(catalogIn(registry, this.#here), wanted, {
      admin,
      key: key.limits,
    });
  }

  /** The person that a key is for. Only an admin can choose somebody else. */
  #owner(registry: Registry, maker: KeyHolder, id: ActorId | undefined) {
    if (id === undefined || id === maker.person.id) return maker;
    if (!maker.admin) {
      throw new AccessDeniedError("Only an admin can do this for others.");
    }
    const person = entryOf(registry.people, id);
    const standing = person && standingOf(registry, id, momentOf(this.#here));
    if (standing === "no-answer") throw new NoAnswerError();
    if (!person || !standing) {
      throw new Error("This person has no access to the workspace.");
    }
    return { person, ...standing };
  }
}

const describeKey = (registry: Registry, { name, person }: AccessKey) =>
  `the key "${name}" of ${entryOf(registry.people, person)?.name ?? "somebody"}`;

const personOfLink = (registry: Registry, link: SignInLink): string =>
  typeof link.for === "string"
    ? (entryOf(registry.people, link.for)?.name ?? "")
    : link.for.name;

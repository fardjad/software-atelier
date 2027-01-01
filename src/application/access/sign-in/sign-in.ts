/** Links that sign in a browser. Each works once, and the browser gets a key of its own for it. */
import {
  accessIn,
  CODE_LASTS_MS,
  changeAccess,
  defaultKeyEnd,
  dropLinks,
  EVERYTHING,
  endKeys,
  entryOf,
  freeName,
  holderOf,
  type KeyId,
  linkWorks,
  type Person,
  type Registry,
  type Rights,
  type SignInLink,
  standingOf,
  withAdmin,
  withoutOldKeys,
} from "../../../model/index.ts";
import { NoAnswerError } from "../authorize/authorize.ts";
import { momentOf, peopleOf } from "../callers.ts";
import { cleanName } from "../names.ts";
import {
  checkedEnd,
  hashOf,
  type IssuedKey,
  issueKey,
  newCode,
} from "../new-key.ts";
import type { CurrentSigningKey, Here, KeyRegistry } from "../ports.ts";

/** Somebody used the link already, it is too old, or it was made for something else. */
export class LinkError extends Error {
  override readonly name = "LinkError";
  constructor() {
    super(
      "This link does not work any more. A link works once, and only for a short time. Ask for a new one, or start the web app again to get one.",
    );
  }
}

export interface LinkPreview {
  /** Whom it signs in. For a new person, only a suggestion. */
  readonly name: string;
  /** You enter your name when you sign in for the first time. */
  readonly asksForName: boolean;
  /** Set if the browser is signed in already. */
  readonly replaces?: {
    readonly name: string;
    /** For whom the links are that end together with the key that the browser has. */
    readonly openLinks: readonly string[];
  };
}

export class SignIn {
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

  /** Whether your browser is signed in at this address already, so that no link is needed. */
  async isSignedIn(address: string): Promise<boolean> {
    const registry = await this.#registry.read();
    const moment = momentOf(this.#here);
    return Object.values(registry.keys).some(
      (key) =>
        key.kind === "user" &&
        key.person === registry.self &&
        key.addresses?.includes(address) &&
        holderOf(registry, key.id, moment)?.admin,
    );
  }

  /** The code of a link that signs you in as an admin. Only `serve` makes one. */
  printedLink(suggestedName: string): Promise<string> {
    const { code, hash } = newCode();
    const { workspace } = this.#here;
    const now = this.#here.now();
    return this.#registry.change((registry) => {
      // Only the last one counts, also if somebody else saw an earlier one.
      const others = dropLinks(
        registry,
        (l) => l.workspace === workspace && l.madeBy === "serve",
      );
      const link: SignInLink = {
        codeHash: hash,
        workspace,
        for: registry.self ?? { name: suggestedName },
        limits: { lists: EVERYTHING },
        madeBy: "serve",
        expiresAt: new Date(now.getTime() + CODE_LASTS_MS).toISOString(),
      };
      return [
        { ...others, links: { ...others.links, [hash]: link } },
        code,
      ] as const;
    });
  }

  /** What the page shows before somebody clicks. It does not use up the link. */
  async preview(code: string, before?: KeyId): Promise<LinkPreview> {
    const registry = await this.#registry.read();
    await this.#refresh(registry, code, before);
    const link = this.#find(registry, code);
    const person = personOf(registry, link);
    const moment = momentOf(this.#here);
    const holder = before && holderOf(registry, before, moment);
    // The key of somebody else stays, because this link gives nobody the right to end it.
    const ends = holder && holder.person.id === person?.id;
    const openLinks = Object.values(registry.links).filter(
      (l) => ends && l.madeBy === before && linkWorks(registry, l, moment),
    );
    return {
      name: person?.name ?? (typeof link.for === "string" ? "" : link.for.name),
      asksForName: !person && link.madeBy === "serve",
      ...(holder
        ? {
            replaces: {
              name: holder.person.name,
              openLinks: openLinks.map(({ for: who }) =>
                typeof who === "string"
                  ? (entryOf(registry.people, who)?.name ?? "")
                  : who.name,
              ),
            },
          }
        : {}),
    };
  }

  /** Uses up a link and gives the browser its key. */
  async swap(options: {
    readonly code: string;
    /** Of a person who signs in with the first link of `serve`. */
    readonly name?: string;
    /** What the browser calls itself, so that you can tell your keys apart. */
    readonly browser: string;
    readonly address: string;
    /** The key that this browser had before. It ends if it is of the same person. */
    readonly replaces?: KeyId;
  }): Promise<IssuedKey> {
    const now = this.#here.now();
    await this.#refresh(await this.#registry.read(), options.code);
    return this.#registry.change(async (before) => {
      const link = this.#find(before, options.code);
      const signingKey = await this.#signing.current(before);
      const known = personOf(before, link);
      const person: Person = known ?? {
        id: crypto.randomUUID(),
        name: freeName(before, cleanName(nameFor(link, options.name))),
      };
      let registry: Registry = {
        ...dropLinks(before, (l) => l.codeHash === link.codeHash),
        people: { ...before.people, [person.id]: person },
      };
      if (link.madeBy === "serve") {
        registry = withAdmin(
          withoutOldKeys(
            { ...registry, self: registry.self ?? person.id },
            link.workspace,
            person.id,
            now,
          ),
          link.workspace,
          person.id,
        );
      } else if (link.rights && !this.#hasRights(registry, person)) {
        const { rights } = link;
        registry = changeAccess(registry, link.workspace, (access) => ({
          rights: { ...access.rights, [person.id]: rights },
        }));
      }
      const { replaces } = options;
      if (replaces) {
        registry = endKeys(
          registry,
          (k) =>
            k.id === replaces &&
            k.kind === "user" &&
            k.person === person.id &&
            k.workspace === link.workspace,
          "replaced",
          now,
        );
      }
      return issueKey(
        registry,
        person,
        {
          name: cleanName(options.browser),
          kind: "user",
          workspace: link.workspace,
          limits: link.limits,
          madeBy: link.madeBy,
          expiresAt: checkedEnd(
            link.keyExpiresAt ?? defaultKeyEnd(now),
            this.#rightsOf(registry, person),
            now,
          ),
          addresses: [options.address],
        },
        signingKey,
        now,
        {
          action:
            link.madeBy === "sso"
              ? "Signed in with an extension"
              : "Signed in with a link",
        },
      );
    });
  }

  #find(registry: Registry, code: string): SignInLink {
    const link = entryOf(registry.links, hashOf(code));
    if (!link || !linkWorks(registry, link, momentOf(this.#here))) {
      throw new LinkError();
    }
    return link;
  }

  #hasRights(registry: Registry, { id }: Person): boolean {
    const { rights } = accessIn(registry, this.#here.workspace);
    return entryOf(rights, id) !== undefined;
  }

  /** What the person may do now, which says when the key ends at the latest. */
  #rightsOf(registry: Registry, { id }: Person): Rights {
    const standing = standingOf(registry, id, momentOf(this.#here));
    if (standing === "no-answer") throw new NoAnswerError();
    if (!standing) throw new LinkError();
    return standing.rights;
  }

  /** Whoever signs in, and whoever made the link, can have come through an extension. */
  async #refresh(registry: Registry, code: string, before?: KeyId) {
    const link = entryOf(registry.links, hashOf(code));
    await this.#here.sso?.refresh(registry, [
      ...(typeof link?.for === "string" ? [link.for] : []),
      ...peopleOf(registry, [link?.madeBy ?? "", before ?? ""]),
    ]);
  }
}

/** Whom a link signs in. One of `serve` is for you, also if you signed in elsewhere since. */
function personOf(registry: Registry, link: SignInLink): Person | undefined {
  const id =
    link.madeBy === "serve"
      ? registry.self
      : typeof link.for === "string"
        ? link.for
        : undefined;
  return id === undefined ? undefined : entryOf(registry.people, id);
}

/** The name of a new person: what you type for yourself, or what an admin typed for a guest. */
function nameFor(link: SignInLink, typed = ""): string {
  if (link.madeBy === "serve") return typed;
  // Otherwise it was for somebody whom the registry does not have any more.
  if (typeof link.for === "string") throw new LinkError();
  return link.for.name;
}

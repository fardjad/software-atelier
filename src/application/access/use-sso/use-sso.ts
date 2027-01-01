/** Signs people in through an extension that an admin chose, and lets an admin choose it. */
import {
  type ActorId,
  accessIn,
  CODE_LASTS_MS,
  changeAccess,
  dropLinks,
  EVERYTHING,
  endKeys,
  entryOf,
  freeName,
  isNamedAdmin,
  type KeyId,
  type Person,
  type Registry,
  type SignedInIdentity,
  type SignInLink,
  type WorkspaceAccess,
} from "../../../model/index.ts";
import type { AskSso } from "../ask-sso/ask-sso.ts";
import { requireAdmin } from "../callers.ts";
import { cleanName } from "../names.ts";
import { newCode } from "../new-key.ts";
import type { Here, KeyRegistry, SsoExtensions } from "../ports.ts";

/** Why somebody could not sign in through the extension. */
export type SsoProblem = "refused" | "no-answer" | "failed";

export class SsoError extends Error {
  override readonly name = "SsoError";
  readonly problem: SsoProblem;

  constructor(problem: SsoProblem, message: string) {
    super(message);
    this.problem = problem;
  }
}

/** An extension that can sign people in. */
export interface SsoChoice {
  readonly id: string;
  readonly title: string;
  /** False if its code is not here, or nobody allowed it. */
  readonly isLoaded: boolean;
}

const LONGEST_ID = 500;
const LONGEST_CLAIMS = 64 * 1024;

export class UseSso {
  readonly #registry: KeyRegistry;
  readonly #extensions: SsoExtensions;
  readonly #ask: AskSso;
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: KeyRegistry;
      readonly extensions: SsoExtensions;
      readonly ask: AskSso;
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#extensions = ports.extensions;
    this.#ask = ports.ask;
    this.#here = here;
  }

  /** The extension that signs people in here, or null. */
  async chosen(): Promise<SsoChoice | null> {
    const { sso } = this.#access(await this.#registry.read());
    return sso ? this.#choice(sso.extension) : null;
  }

  /** Those that an admin can choose. */
  available(): readonly SsoChoice[] {
    return this.#extensions.list().map((id) => this.#choice(id));
  }

  /**
   * Turns an extension on, changes it, or turns it off with null. Whoever is no admin named here
   * loses all keys, because from then on somebody else says who they are.
   */
  async choose(by: KeyId, extension: string | null): Promise<void> {
    await this.#registry.change((registry) => {
      requireAdmin(registry, by, this.#here);
      const { sso } = this.#access(registry);
      if ((sso?.extension ?? null) === extension) return [registry, undefined];
      if (extension !== null && !this.#extensions.find(extension)) {
        throw new Error(
          `The extension "${extension}" is not loaded, or cannot sign people in.`,
        );
      }
      return [
        this.#switched(registry, extension),
        undefined,
        {
          by,
          workspace: this.#here.workspace,
          action:
            extension === null
              ? `Turned off signing in with ${sso?.extension}`
              : `Turned on signing in with ${extension}`,
        },
      ];
    });
  }

  /** Where the browser goes to sign in. */
  async start(callbackUrl: string): Promise<Response> {
    const { provider } = await this.#provider();
    try {
      return await provider.startSignIn(callbackUrl);
    } catch (err) {
      throw failed(err);
    }
  }

  /** The code of a link that signs in whoever came back from the provider. */
  async finish(request: Request): Promise<string> {
    const { id: extension, provider } = await this.#provider();
    let identity: SignedInIdentity | undefined;
    try {
      identity = await provider.finishSignIn(request);
      if (identity) checkIdentity(provider.issuer, identity);
    } catch (err) {
      throw failed(err);
    }
    if (!identity) throw refused();
    const { externalId, claims } = identity;
    // Before anything is saved, so that a stranger leaves nothing behind.
    const rights = await this.#ask.rightsNow(provider, externalId, claims);
    if (rights === "refused") throw refused();
    if (rights === "no-answer") {
      throw new SsoError(
        "no-answer",
        "The extension does not say what you may do.",
      );
    }
    const { issuer } = provider;
    const { id, code } = await this.#save({ extension, issuer }, identity);
    this.#ask.forget(id);
    return code;
  }

  #save(
    { extension, issuer }: { extension: string; issuer: string },
    { externalId, name, claims }: SignedInIdentity,
  ): Promise<{ readonly id: ActorId; readonly code: string }> {
    const { code, hash } = newCode();
    const { workspace } = this.#here;
    const now = this.#here.now();
    return this.#registry.change((before) => {
      const { sso } = this.#access(before);
      if (sso?.extension !== extension) throw refused();
      const known = Object.values(before.people).find((p) =>
        p.identities?.some(
          (i) =>
            i.provider === extension &&
            i.issuer === issuer &&
            i.externalId === externalId,
        ),
      );
      const person: Person = known ?? {
        id: crypto.randomUUID(),
        // Never the person who has this name already.
        name: freeName(before, cleanName(name)),
        identities: [{ provider: extension, issuer, externalId }],
      };
      const link: SignInLink = {
        codeHash: hash,
        workspace,
        for: person.id,
        limits: { lists: EVERYTHING },
        madeBy: "sso",
        expiresAt: new Date(now.getTime() + CODE_LASTS_MS).toISOString(),
      };
      const registry = changeAccess(
        { ...before, people: { ...before.people, [person.id]: person } },
        workspace,
        ({ rights }) => ({
          sso: {
            ...sso,
            people: {
              ...sso.people,
              [person.id]: claims === undefined ? {} : { claims },
            },
          },
          // It gives nothing, because the extension does that. An admin can block here.
          rights: entryOf(rights, person.id)
            ? rights
            : { ...rights, [person.id]: { lists: { allow: [], block: [] } } },
        }),
      );
      return [
        { ...registry, links: { ...registry.links, [hash]: link } },
        { id: person.id, code },
      ] as const;
    });
  }

  #switched(registry: Registry, extension: string | null): Registry {
    const { workspace } = this.#here;
    const isNamed = (id: ActorId) => isNamedAdmin(registry, workspace, id);
    const ended = endKeys(
      registry,
      (key) => key.workspace === workspace && !isNamed(key.person),
      "admin",
      this.#here.now(),
    );
    const withoutLinks = dropLinks(
      ended,
      (link) =>
        link.workspace === workspace &&
        link.madeBy !== "serve" &&
        (link.madeBy === "sso" ||
          typeof link.for !== "string" ||
          !isNamed(link.for)),
    );
    return changeAccess(
      withoutLinks,
      workspace,
      ({ sso, rights }): Partial<WorkspaceAccess> => ({
        sso: extension === null ? undefined : { extension, people: {} },
        // Nobody else gives them anything now.
        rights: Object.fromEntries(
          Object.entries(rights).filter(
            ([id]) => isNamed(id) || !entryOf(sso?.people ?? {}, id),
          ),
        ),
      }),
    );
  }

  async #provider() {
    const { sso } = this.#access(await this.#registry.read());
    const provider = sso && this.#extensions.find(sso.extension);
    if (sso && provider) return { id: sso.extension, provider };
    throw new SsoError(
      "no-answer",
      sso
        ? `The extension "${sso.extension}" that signs people in is not loaded.`
        : "No extension signs people in here.",
    );
  }

  #choice(id: string): SsoChoice {
    const provider = this.#extensions.find(id);
    return { id, title: provider?.title ?? id, isLoaded: !!provider };
  }

  #access(registry: Registry) {
    return accessIn(registry, this.#here.workspace);
  }
}

const refused = () =>
  new SsoError("refused", "The extension does not let you in.");

const failed = (err: unknown) => {
  console.error("[atelier] signing in with the extension failed:", err);
  return new SsoError("failed", "Signing in with the extension failed.");
};

/** The code of an extension can return anything. */
function checkIdentity(
  issuer: string,
  { externalId, name, claims }: SignedInIdentity,
): void {
  if (typeof issuer !== "string" || !issuer || issuer.length > LONGEST_ID) {
    throw new Error("`issuer` has to be a text that is not empty.");
  }
  if (
    typeof externalId !== "string" ||
    !externalId ||
    externalId.length > LONGEST_ID
  ) {
    throw new Error("`externalId` has to be a text that is not empty.");
  }
  if (typeof name !== "string") throw new Error("`name` has to be a text.");
  cleanName(name);
  if ((JSON.stringify(claims) ?? "").length > LONGEST_CLAIMS) {
    throw new Error("`claims` are longer than 64 KB.");
  }
}

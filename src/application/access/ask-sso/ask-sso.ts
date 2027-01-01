/**
 * Asks the extension that signs people in what they may do now, and remembers the answers for a
 * short time. The rules read an answer while the registry is locked, so nobody waits for a
 * provider then.
 */
import {
  type ActorId,
  type AuthProvider,
  accessIn,
  type Grant,
  type InitiativeName,
  isNamedAdmin,
  type Lists,
  type Registry,
  type SignedInRights,
  type SsoAnswer,
  type WorkspaceKey,
} from "../../../model/index.ts";
import type { SsoAnswers, SsoExtensions } from "../ports.ts";

/** How long an answer counts before Atelier asks again. */
export const ANSWER_LASTS_MS = 30_000;
/** For what still runs with an answer that was good when it began. */
const GRACE_MS = 30_000;
/** A provider that has a problem is not asked for every request. */
const NO_ANSWER_LASTS_MS = 3_000;
const PROVIDER_WAITS_MS = 5_000;

interface Saved {
  /** Another sign-in can have changed them. */
  readonly claims: string;
  readonly extension: string;
  readonly rights: SignedInRights | "refused" | "no-answer";
  readonly answer: SsoAnswer;
  readonly at: number;
}

export class AskSso implements SsoAnswers {
  readonly #extensions: SsoExtensions;
  readonly #here: {
    readonly workspace: WorkspaceKey;
    readonly now: () => Date;
    readonly lastsMs: number;
  };
  readonly #saved = new Map<ActorId, Saved>();
  readonly #asking = new Map<ActorId, Promise<void>>();

  constructor(
    ports: { readonly extensions: SsoExtensions },
    here: {
      readonly workspace: WorkspaceKey;
      readonly now: () => Date;
      readonly lastsMs?: number | undefined;
    },
  ) {
    this.#extensions = ports.extensions;
    this.#here = { ...here, lastsMs: here.lastsMs ?? ANSWER_LASTS_MS };
  }

  /** The last answer. One that is too old says nothing any more. */
  readonly about = (person: ActorId): SsoAnswer => {
    const saved = this.#saved.get(person);
    return saved && this.#age(saved) < this.#here.lastsMs + GRACE_MS
      ? saved.answer
      : "no-answer";
  };

  /** Asks about these people, except those whose answer is still good. It never fails. */
  async refresh(registry: Registry, people: Iterable<ActorId>): Promise<void> {
    const { workspace } = this.#here;
    const { sso } = accessIn(registry, workspace);
    if (!sso) return;
    const ask = [...new Set(people)].filter(
      (id) =>
        Object.hasOwn(sso.people, id) && !isNamedAdmin(registry, workspace, id),
    );
    if (ask.length === 0) return;
    await Promise.all(
      ask.map((id) => {
        const running = this.#asking.get(id);
        if (running) return running;
        const next = this.#refreshOne(registry, id).finally(() =>
          this.#asking.delete(id),
        );
        this.#asking.set(id, next);
        return next;
      }),
    );
  }

  /** What the extension says about somebody who signs in. Nothing is remembered. */
  async rightsNow(
    provider: AuthProvider,
    externalId: string,
    claims: unknown,
  ): Promise<SignedInRights | "refused" | "no-answer"> {
    try {
      const rights = await within(
        provider.rightsOf(externalId, claims),
        PROVIDER_WAITS_MS,
      );
      return rights === undefined ? "refused" : checkedRights(rights);
    } catch (err) {
      console.error(
        "[atelier] the extension that signs people in could not say what somebody may do:",
        err,
      );
      return "no-answer";
    }
  }

  /** Forgets what was said about somebody, because they just signed in again. */
  forget(person: ActorId): void {
    this.#saved.delete(person);
  }

  async #refreshOne(registry: Registry, id: ActorId): Promise<void> {
    const { sso } = accessIn(registry, this.#here.workspace);
    if (!sso) return;
    const { extension } = sso;
    const claims = JSON.stringify(sso.people[id]?.claims) ?? "";
    const before = this.#saved.get(id);
    const isGood =
      before !== undefined &&
      before.extension === extension &&
      before.claims === claims &&
      this.#age(before) <
        (before.rights === "no-answer"
          ? Math.min(NO_ANSWER_LASTS_MS, this.#here.lastsMs)
          : this.#here.lastsMs);
    const rights = isGood ? before.rights : await this.#ask(registry, id);
    // An initiative can be deleted, and another one get its id, so this is done each time.
    const answer = await this.#answer(rights);
    this.#saved.set(id, {
      claims,
      extension,
      rights,
      answer,
      at: isGood ? before.at : this.#here.now().getTime(),
    });
  }

  #ask(registry: Registry, id: ActorId): Promise<Saved["rights"]> {
    const { sso } = accessIn(registry, this.#here.workspace);
    const extension = sso?.extension ?? "";
    const provider = this.#extensions.find(extension);
    // Without its code, nobody can say anything. Its people are not refused because of that.
    if (!provider) return Promise.resolve("no-answer");
    const identity = registry.people[id]?.identities?.find(
      (i) => i.provider === extension && i.issuer === provider.issuer,
    );
    // It asks another provider now, which does not know them.
    if (!identity) return Promise.resolve("refused");
    return this.rightsNow(
      provider,
      identity.externalId,
      sso?.people[id]?.claims,
    );
  }

  async #answer(rights: Saved["rights"]): Promise<SsoAnswer> {
    if (typeof rights === "string") return rights;
    const { lists, admin = false, keysEndAt, initiatives } = rights;
    let names: readonly InitiativeName[] | undefined;
    if (initiatives) {
      const all = await this.#extensions.initiatives().catch(() => null);
      if (!all) return "no-answer";
      names = initiatives.flatMap((id) => all.get(id) ?? []);
    }
    return {
      lists,
      admin,
      ...(names ? { initiatives: names } : {}),
      ...(keysEndAt ? { keysEndAt } : {}),
    };
  }

  #age({ at }: Saved): number {
    return this.#here.now().getTime() - at;
  }
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`It did not answer within ${ms / 1000} s.`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const isStrings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");

const isGrant = (value: unknown): value is Grant => {
  const { set, permission } = (value ?? {}) as Record<string, unknown>;
  return (typeof set === "string") !== (typeof permission === "string");
};

/** The code of an extension can return anything, and a mistake must not give more. */
function checkedRights(rights: SignedInRights): SignedInRights {
  const { lists, initiatives, admin, keysEndAt } = rights;
  const { allow, block } = (lists ?? {}) as Partial<Lists>;
  const isRight =
    (allow === "everything" ||
      (Array.isArray(allow) && (allow as unknown[]).every(isGrant))) &&
    isStrings(block) &&
    (initiatives === undefined || isStrings(initiatives)) &&
    (admin === undefined || typeof admin === "boolean") &&
    (keysEndAt === undefined || !Number.isNaN(Date.parse(keysEndAt)));
  if (!isRight) {
    throw new Error(
      "`rightsOf` returned something that is not `SignedInRights`.",
    );
  }
  return rights;
}

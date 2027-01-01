/**
 * How a program without a browser gets a key: it shows a short code, and a person types it into a
 * browser that is signed in. Nobody else learns that a program asked, because anybody can ask.
 */
import { randomInt } from "node:crypto";
import {
  type AccessRequest,
  askerOf,
  CODE_LASTS_MS,
  defaultKeyEnd,
  EVERYTHING,
  entryOf,
  holderOf,
  isOver,
  type KeyHolder,
  type KeyId,
  type Limits,
  limitsOfNewKey,
  may,
  type PermissionName,
  type Registry,
  type Time,
} from "../../../model/index.ts";
import {
  AccessDeniedError,
  momentOf,
  peopleOf,
  requirePerson,
} from "../callers.ts";
import { catalogIn } from "../counting.ts";
import { cleanName } from "../names.ts";
import {
  checkedEnd,
  hashOf,
  type IssuedKey,
  issueKey,
  newCode,
} from "../new-key.ts";
import type { CurrentSigningKey, Here, KeyRegistry } from "../ports.ts";

/** Without vowels, so that no code is a word, and without digits that look like letters. */
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const CODE_LENGTH = 8;
/** Anybody who reaches the web app can ask, so only so many can wait in a workspace. */
export const MOST_WAITING = 100;

/** Nobody asked with this code, or it is too old, or its key was given out already. */
export class AccessRequestError extends Error {
  override readonly name = "AccessRequestError";
}

const gone = () =>
  new AccessRequestError(
    "This code does not work. It lasts 10 minutes and works once. Check what you typed, or ask for a new one.",
  );

export interface WaitingAccess {
  readonly kind: AccessRequest["kind"];
  readonly expiresAt: Time;
  /** What the key can have, so that the person can take some of it away. */
  readonly permissions: readonly {
    readonly name: PermissionName;
    readonly description: string;
  }[];
}

export class RequestAccess {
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

  /** `code` is for the person, and only who has `secret` can get the key. */
  ask(kind: AccessRequest["kind"]): Promise<{
    readonly code: string;
    readonly secret: string;
    readonly expiresAt: Time;
  }> {
    const { workspace } = this.#here;
    const now = this.#here.now();
    return this.#registry.change((registry) => {
      const waiting = Object.entries(registry.requests).filter(
        ([, r]) => !isOver(r.expiresAt, now),
      );
      // Anybody can ask, so a flood must not keep others out until it runs out.
      const mayGo = waiting
        .filter(([, r]) => r.workspace === workspace && !r.allowed)
        .sort(([, a], [, b]) => a.expiresAt.localeCompare(b.expiresAt))
        .map(([hash]) => hash);
      const tooMany = new Set(
        mayGo.slice(0, Math.max(0, mayGo.length + 1 - MOST_WAITING)),
      );
      const requests = Object.fromEntries(
        waiting.filter(([hash]) => !tooMany.has(hash)),
      );
      let code = typedCode();
      while (hashOf(code) in requests) code = typedCode();
      const { code: secret, hash: pollHash } = newCode();
      const expiresAt = new Date(now.getTime() + CODE_LASTS_MS).toISOString();
      const codeHash = hashOf(code);
      requests[codeHash] = { kind, codeHash, workspace, pollHash, expiresAt };
      return [
        { ...registry, requests },
        {
          code: `${code.slice(0, CODE_LENGTH / 2)}-${code.slice(CODE_LENGTH / 2)}`,
          secret,
          expiresAt,
        },
      ] as const;
    });
  }

  /** What a person sees before they allow it. */
  async look(by: KeyId, code: string): Promise<WaitingAccess> {
    const registry = await this.#registry.read();
    const person = requirePerson(registry, by, this.#here);
    const { kind, expiresAt } = this.#find(registry, person, code);
    const catalog = catalogIn(registry, this.#here);
    return {
      kind,
      expiresAt,
      // The rights of a controller are fixed.
      permissions:
        kind === "controller"
          ? []
          : catalog.permissions
              .filter(({ name }) => may(catalog, askerOf(person), name))
              .map(({ name, description }) => ({
                name,
                description,
              })),
    };
  }

  async allow(
    by: KeyId,
    code: string,
    wanted: {
      readonly name: string;
      readonly limits?: Limits;
      readonly keyExpiresAt?: Time;
    },
  ): Promise<void> {
    const now = this.#here.now();
    await this.#registry.change((registry) => {
      const person = requirePerson(registry, by, this.#here);
      const found = this.#find(registry, person, code);
      const allowed: AccessRequest = {
        ...found,
        allowed: {
          by,
          name: cleanName(wanted.name),
          ...(found.kind === "controller"
            ? {}
            : { limits: wanted.limits ?? { lists: EVERYTHING } }),
          keyExpiresAt: checkedEnd(
            wanted.keyExpiresAt ?? defaultKeyEnd(now),
            person.rights,
            now,
            person.key,
          ),
        },
      };
      return [
        {
          ...registry,
          requests: { ...registry.requests, [found.codeHash]: allowed },
        },
        undefined,
      ];
    });
  }

  /** Gives the key once to the program that asked. Null while nobody allowed it. */
  async collect(secret: string): Promise<IssuedKey | null> {
    const pollHash = hashOf(secret);
    const find = (registry: Registry) => {
      const found = Object.values(registry.requests).find(
        (r) => r.pollHash === pollHash,
      );
      if (!found || !this.#counts(found)) throw gone();
      return found;
    };
    // Most of the time nobody has allowed it yet, and then nothing has to be locked.
    const registry = await this.#registry.read();
    const waiting = find(registry).allowed;
    if (!waiting) return null;
    await this.#here.sso?.refresh(registry, peopleOf(registry, [waiting.by]));

    const now = this.#here.now();
    return this.#registry.change<IssuedKey | null>(async (before) => {
      const { codeHash, kind, allowed } = find(before);
      if (!allowed) return [before, null];
      // It ends with the key that allowed it, as an unused link does.
      const maker = holderOf(before, allowed.by, momentOf(this.#here));
      if (!maker || (kind === "controller" && !maker.admin)) throw gone();
      const { [codeHash]: _used, ...requests } = before.requests;
      return issueKey(
        { ...before, requests },
        maker.person,
        {
          name: allowed.name,
          kind,
          workspace: this.#here.workspace,
          ...(allowed.limits
            ? { limits: this.#within(before, maker, allowed.limits) }
            : {}),
          madeBy: allowed.by,
          expiresAt: checkedEnd(allowed.keyExpiresAt, maker.rights, now),
        },
        await this.#signing.current(before),
        now,
        {
          by: allowed.by,
          action: `Allowed a program to use the key "${allowed.name}"`,
        },
      );
    });
  }

  #counts({ workspace, expiresAt }: AccessRequest): boolean {
    return (
      workspace === this.#here.workspace && !isOver(expiresAt, this.#here.now())
    );
  }

  #find(registry: Registry, person: KeyHolder, code: string): AccessRequest {
    const letters = code.toUpperCase().replace(/[^A-Z]/g, "");
    const found = entryOf(registry.requests, hashOf(letters));
    if (!found || found.allowed || !this.#counts(found)) throw gone();
    if (found.kind === "controller" && !person.admin) {
      throw new AccessDeniedError("Only an admin can allow a controller.");
    }
    return found;
  }

  #within(
    registry: Registry,
    { admin, key }: KeyHolder,
    wanted: Limits,
  ): Limits {
    if (!key.limits) throw new AccessDeniedError("This key has no limits.");
    return limitsOfNewKey(catalogIn(registry, this.#here), wanted, {
      admin,
      key: key.limits,
    });
  }
}

const typedCode = (): string =>
  Array.from({ length: CODE_LENGTH }, () =>
    LETTERS.charAt(randomInt(LETTERS.length)),
  ).join("");

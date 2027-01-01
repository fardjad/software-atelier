import { createHash, randomBytes } from "node:crypto";
import {
  type AccessKey,
  defaultKeyEnd,
  isOver,
  keyEndWithin,
  type Person,
  type Registry,
  type Rights,
  type Time,
} from "../../model/index.ts";
import type { RegistryChange, RegistryResult, SigningKey } from "./ports.ts";

/** What a person or a program gets once. Atelier does not keep it. */
export interface IssuedKey {
  readonly key: AccessKey;
  readonly token: string;
  /** With it, a program can check a web app before it sends the key. */
  readonly publicKey: string;
}

/** A secret that nobody can guess, and what the registry keeps of it. */
export function newCode(): { readonly code: string; readonly hash: string } {
  const code = randomBytes(32).toString("base64url");
  return { code, hash: hashOf(code) };
}

export const hashOf = (code: string): string =>
  createHash("sha256").update(code).digest("base64url");

/**
 * The end that somebody chose, but no later than the access of the person. A key that ends sooner
 * than others, such as the one of a borrowed computer, also makes none that works longer.
 */
export function checkedEnd(
  wanted: Time,
  rights: Rights | undefined,
  now: Date,
  maker?: AccessKey,
): Time {
  const time = Date.parse(wanted);
  if (Number.isNaN(time)) throw new Error(`"${wanted}" is no date.`);
  const endsSooner =
    maker && maker.expiresAt < defaultKeyEnd(new Date(maker.createdAt));
  const end = keyEndWithin(
    keyEndWithin(new Date(time).toISOString(), rights),
    endsSooner ? { endsAt: maker.expiresAt } : undefined,
  );
  if (isOver(end, now)) throw new Error("The key would have ended already.");
  return end;
}

/** Saves a new key and signs its token. */
export function issueKey(
  registry: Registry,
  person: Person,
  fields: Omit<AccessKey, "id" | "person" | "signingKey" | "createdAt">,
  signingKey: SigningKey,
  now: Date,
  /** What the log says. Without `by`, whoever gets the key did it. */
  change: Pick<RegistryChange, "by" | "action">,
): RegistryResult<IssuedKey> {
  const { publicKey } = signingKey;
  const key: AccessKey = {
    ...fields,
    id: crypto.randomUUID(),
    person: person.id,
    signingKey: publicKey,
    createdAt: now.toISOString(),
  };
  const token = signingKey.signToken({
    id: key.id,
    actorId: person.id,
    name: person.name,
    kind: key.kind,
    createdAt: key.createdAt,
    expiresAt: key.expiresAt,
  });
  return [
    { ...registry, keys: { ...registry.keys, [key.id]: key } },
    { key, token, publicKey },
    { by: key.id, workspace: key.workspace, ...change },
  ];
}

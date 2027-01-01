/** The Ed25519 key of this machine. It signs the keys of people, and proofs of the web app. */
import {
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  randomBytes,
  sign,
} from "node:crypto";
import { z } from "zod";
import type {
  SigningKey,
  TokenClaims,
  WebAppProof,
} from "../../../application/access/index.ts";
import type { SigningKeySource } from "../../../model/index.ts";
import { isSignedBy, proofText } from "../../shared/web-app-proof.ts";

const SECRET_BYTES = 32;
/** The bytes in front of an Ed25519 key in its usual format (PKCS #8). */
const PRIVATE_KEY_START = Buffer.from(
  "302e020100300506032b657004220420",
  "hex",
);

const encode = (value: object): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token with any other header is refused, so nobody can choose how it is checked. */
const HEADER = encode({ alg: "EdDSA", typ: "JWT" });

const seconds = z.number().int().nonnegative();
const payloadSchema = z.object({
  jti: z.string(),
  sub: z.string(),
  name: z.string(),
  kind: z.enum(["user", "cli", "client", "controller", "agent"]),
  iat: seconds,
  exp: seconds,
  role: z
    .object({
      id: z.string(),
      initiative: z.string(),
      controllerKeyId: z.string(),
    })
    .exactOptional(),
});

const toSeconds = (time: string) => Math.floor(Date.parse(time) / 1000);
const toTime = (at: number) => new Date(at * 1000).toISOString();

/** 32 random bytes as text, which is all that a signing key is. */
export const newSecret = (): string =>
  randomBytes(SECRET_BYTES).toString("base64url");

/** Null if the text is no signing key. */
export function openSigningKey(
  secret: string,
  source: SigningKeySource,
): SigningKey | null {
  const text = secret.trim();
  const raw = Buffer.from(text, "base64");
  if (!/^[\w+/-]+={0,2}$/.test(text) || raw.length !== SECRET_BYTES) {
    return null;
  }
  return new Ed25519Key(
    createPrivateKey({
      key: Buffer.concat([PRIVATE_KEY_START, raw]),
      format: "der",
      type: "pkcs8",
    }),
    source,
  );
}

class Ed25519Key implements SigningKey {
  readonly #key: KeyObject;
  readonly source: SigningKeySource;
  readonly publicKey: string;

  constructor(key: KeyObject, source: SigningKeySource) {
    this.#key = key;
    this.source = source;
    this.publicKey = createPublicKey(key)
      .export({ format: "der", type: "spki" })
      .subarray(-32)
      .toString("base64url");
  }

  signToken(claims: TokenClaims): string {
    const { id, actorId, name, kind, createdAt, expiresAt, role } = claims;
    const payload: z.infer<typeof payloadSchema> = {
      jti: id,
      sub: actorId,
      name,
      kind,
      iat: toSeconds(createdAt),
      exp: toSeconds(expiresAt),
      ...(role ? { role } : {}),
    };
    const signed = `${HEADER}.${encode(payload)}`;
    return `${signed}.${this.#sign(signed)}`;
  }

  readToken(token: string): TokenClaims | null {
    const [header, payload = "", signature = "", ...more] = token.split(".");
    if (
      header !== HEADER ||
      more.length > 0 ||
      !isSignedBy(this.publicKey, `${header}.${payload}`, signature)
    ) {
      return null;
    }
    const { data } = payloadSchema.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString()),
    );
    if (!data) return null;
    const { jti, sub, name, kind, iat, exp, role } = data;
    return {
      id: jti,
      actorId: sub,
      name,
      kind,
      createdAt: toTime(iat),
      expiresAt: toTime(exp),
      ...(role ? { role } : {}),
    };
  }

  signProof(proof: WebAppProof): string {
    return this.#sign(proofText(proof));
  }

  #sign(text: string): string {
    return sign(null, Buffer.from(text), this.#key).toString("base64url");
  }
}

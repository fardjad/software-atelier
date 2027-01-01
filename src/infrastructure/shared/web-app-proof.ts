/**
 * How a web app shows that it holds the signing key. A client checks this before it sends its key,
 * because another program can have taken the port, and the address is in a file of the project.
 */
import { createPublicKey, randomBytes, verify } from "node:crypto";

export interface ProofFields {
  readonly nonce: string;
  readonly address: string;
  readonly workspace: string;
}

/** The text of a token starts with `eyJ`, so what is signed here never works as one. */
export const proofText = ({ nonce, address, workspace }: ProofFields): string =>
  `atelier-web-app-proof:v1:${JSON.stringify([nonce, address, workspace])}`;

export const newNonce = (): string => randomBytes(24).toString("base64url");

/** The bytes in front of an Ed25519 key in its usual format (SPKI). */
const PUBLIC_KEY_START = Buffer.from("302a300506032b6570032100", "hex");

/** Whether the private half of `publicKey`, which has 32 bytes, signed this text. */
export function isSignedBy(
  publicKey: string,
  text: string,
  signature: string,
): boolean {
  const raw = Buffer.from(publicKey, "base64url");
  if (raw.length !== 32) return false;
  const key = createPublicKey({
    key: Buffer.concat([PUBLIC_KEY_START, raw]),
    format: "der",
    type: "spki",
  });
  return verify(
    null,
    Buffer.from(text),
    key,
    Buffer.from(signature, "base64url"),
  );
}

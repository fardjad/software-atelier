/** Signs for a client that this is the web app that it wants to send its key to. */
import type { WebAppStatus } from "../protocol/web-app.ts";
import type { Gate } from "./gate.ts";

/**
 * Undefined if nobody asked. If the client came through another
 * address, such as a tunnel with another port, this signs the address that the web app has, so
 * that the client can say what is wrong. It never signs one that belongs to somebody else.
 */
export async function proofFor(
  { access }: Gate,
  asked: URLSearchParams,
  /** All addresses of the web app. The request names the port of a tunnel. */
  own: readonly [string, ...string[]],
): Promise<WebAppStatus["proof"]> {
  const nonce = asked.get("nonce");
  if (nonce === null) return undefined;
  const wanted = asked.get("address") ?? "";
  const address = own.includes(wanted) ? wanted : own[0];
  try {
    const proof = await access.proveWebApp.prove({ nonce, address }, own);
    return { address, ...proof };
  } catch {
    // Without a proof, the client sends no key.
    return undefined;
  }
}

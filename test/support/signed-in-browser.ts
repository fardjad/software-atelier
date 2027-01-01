/** Signs Sam in to the code of the browser that runs in this process, as an admin. */
import type { Me } from "../../src/infrastructure/protocol/sign-in.ts";
import { refreshSession } from "../../src/infrastructure/web-ui/access/session.ts";

/** For tests that draw a component without a page and without a web app. */
export async function signInBrowser(): Promise<void> {
  const me: Me = { id: "sam", name: "Sam", isAdmin: true, permissions: [] };
  const plainPage = globalThis.document;
  const plainFetch = globalThis.fetch;
  globalThis.document = { body: { dataset: { signIn: "test" } } } as never;
  globalThis.fetch = (async () => Response.json(me)) as never;
  try {
    await refreshSession();
  } finally {
    globalThis.document = plainPage;
    globalThis.fetch = plainFetch;
  }
}

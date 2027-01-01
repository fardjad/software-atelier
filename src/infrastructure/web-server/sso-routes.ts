/** The routes through which an extension signs a browser in. All of them work without a key. */
import type { Context, Hono } from "hono";
import { SsoError } from "../../application/access/index.ts";
import {
  SSO_CALLBACK_PATH,
  SSO_PATH,
  SSO_PROBLEM_HASH,
  SSO_START_PATH,
  type SsoAnswerView,
} from "../protocol/sso.ts";
import type { Gate } from "./gate.ts";
import { needs } from "./needs.ts";
import { linkWith } from "./sign-in-links.ts";

export function addSsoRoutes(app: Hono, { access }: Gate): void {
  if (!access) return;
  const { useSso } = access;

  /** The provider comes back to the address that the browser shows, where its key is. */
  const originOf = (c: Context) => new URL(c.req.url).origin;
  /** What went wrong is a word, so that nobody can put a text of their own on the page. */
  const orProblem = async (c: Context, answer: () => Promise<Response>) => {
    try {
      return await answer();
    } catch (err) {
      if (!(err instanceof SsoError)) throw err;
      return goTo(c, `${originOf(c)}/${SSO_PROBLEM_HASH}${err.problem}`);
    }
  };

  app.get(SSO_PATH, needs("public"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ sso: await useSso.chosen() } satisfies SsoAnswerView);
  });

  app.get(SSO_START_PATH, needs("public"), (c) =>
    orProblem(c, () => useSso.start(`${originOf(c)}${SSO_CALLBACK_PATH}`)),
  );

  // Some providers send a form.
  app.on(["GET", "POST"], SSO_CALLBACK_PATH, needs("public"), (c) =>
    orProblem(c, async () =>
      goTo(c, linkWith(originOf(c), await useSso.finish(c.req.raw))),
    ),
  );
}

/** Always with a `GET`, and the address of this page goes to nobody. */
function goTo(c: Context, address: string): Response {
  c.header("Cache-Control", "no-store");
  c.header("Referrer-Policy", "no-referrer");
  return c.redirect(address, 303);
}

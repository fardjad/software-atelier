/** The routes with which a browser swaps a link for a key, and finds out what its key may do. */
import { createHash } from "node:crypto";
import type { Hono } from "hono";
import { z } from "zod";
import type { WorkspaceKey } from "../../model/index.ts";
import {
  type LinkInfo,
  ME_PATH,
  type Me,
  SIGN_IN_PATH,
  type SignedIn,
} from "../protocol/sign-in.ts";
import type { Access } from "../shared/access.ts";
import { type Gate, keyIn } from "./gate.ts";
import { needs } from "./needs.ts";

const codeSchema = z.object({ code: z.string().min(1).max(200) });
const swapSchema = codeSchema.extend({ name: z.string().max(200).optional() });

/** Tells workspaces apart in the storage of a browser, and says nothing about their folders. */
export const browserNameOf = (workspace: WorkspaceKey): string =>
  createHash("sha256").update(workspace).digest("base64url").slice(0, 16);

/** The key that a browser had before. One that does not work any more is as good as none. */
const holderIn = async (access: Access, request: Request) => {
  const key = keyIn(request);
  return key ? ((await access.authorize.identify(key))?.holder ?? null) : null;
};

export function addSignInRoutes(app: Hono, gate: Gate): void {
  app.get(ME_PATH, needs("person"), (c) => {
    const caller = gate.callerOf(c);
    return c.json({
      id: caller.actor.actorId,
      name: caller.actor.name,
      isAdmin: gate.allows(caller, "admin"),
      permissions: gate.permissionsOf(caller),
    } satisfies Me);
  });

  const { access } = gate;

  app.post(`${SIGN_IN_PATH}/preview`, needs("public"), async (c) => {
    const { code } = codeSchema.parse(await c.req.json());
    const before = await holderIn(access, c.req.raw);
    return c.json(
      (await access.signIn.preview(code, before?.key.id)) satisfies LinkInfo,
    );
  });

  app.post(SIGN_IN_PATH, needs("public"), async (c) => {
    const { code, name } = swapSchema.parse(await c.req.json());
    const before = await holderIn(access, c.req.raw);
    const { token } = await access.signIn.swap({
      code,
      ...(name ? { name } : {}),
      browser: browserFrom(c.req.header("User-Agent")),
      address: new URL(c.req.url).origin,
      ...(before ? { replaces: before.key.id } : {}),
    });
    c.header("Cache-Control", "no-store");
    return c.json({ key: token } satisfies SignedIn);
  });
}

/** For example "Firefox on Linux", so that you can tell your keys apart. */
export function browserFrom(userAgent = ""): string {
  const find = (names: readonly (readonly [RegExp, string])[]) =>
    names.find(([pattern]) => pattern.test(userAgent))?.[1];
  // Most browsers also name others, so the order matters.
  const browser = find([
    [/Edg\w*\//, "Edge"],
    [/OPR\//, "Opera"],
    [/Firefox\//, "Firefox"],
    [/Chrom(e|ium)\//, "Chrome"],
    [/Safari\//, "Safari"],
  ]);
  const system = find([
    [/iPhone|iPad/, "iOS"],
    [/Android/, "Android"],
    [/Mac OS X/, "macOS"],
    [/Windows/, "Windows"],
    [/Linux|X11/, "Linux"],
  ]);
  return [browser ?? "Browser", system].filter(Boolean).join(" on ");
}

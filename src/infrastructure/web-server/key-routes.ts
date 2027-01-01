/** The routes for programs without a browser: what their key can do, and how they get one. */
import type { Hono } from "hono";
import { z } from "zod";
import { isAmong } from "../../model/index.ts";
import {
  ACCESS_REQUEST_PATH,
  type AccessToAllow,
  type Asked,
  COLLECT_EVERY_MS,
  type Collected,
  KEY_PATH,
  type KeyInfo,
} from "../protocol/keys.ts";
import { type Gate, keyIn, RefusedError } from "./gate.ts";
import { needs } from "./needs.ts";

const askSchema = z.object({ kind: z.enum(["cli", "controller"]) });
const collectSchema = z.object({ secret: z.string().min(1).max(200) });
const codeSchema = z.object({ code: z.string().min(1).max(40) });
const allowSchema = codeSchema.extend({
  name: z.string().max(200),
  /** What the person took away. */
  block: z.array(z.string().max(200)).max(1000),
});

export function addKeyRoutes(
  app: Hono,
  gate: Gate,
  /** Shown to the person who allows a program. */
  workspaceDir: string,
): void {
  const { access } = gate;
  if (!access) return;

  // Every key may do this, so the need is only that there is one.
  app.get(KEY_PATH, needs("public"), async (c) => {
    const caller = await callerWith(gate, c.req.raw);
    const { key, person, rights } = caller.holder;
    const ofPerson = rights.initiatives;
    const initiatives = key.limits?.initiatives?.filter((name) =>
      isAmong(name, ofPerson),
    ) ?? [...(ofPerson ?? [])];
    const isLimited = !gate.reachesAll(caller);
    return c.json({
      id: key.id,
      name: key.name,
      kind: key.kind,
      person: person.name,
      permissions: [...gate.permissionsOf(caller)],
      ...(isLimited ? { initiatives } : {}),
      expiresAt: key.expiresAt,
    } satisfies KeyInfo);
  });
  app.delete(KEY_PATH, needs("public"), async (c) => {
    const { holder } = await callerWith(gate, c.req.raw);
    await access.manageKeys.logout(holder.key.id);
    return c.json({ ok: true });
  });

  app.post(ACCESS_REQUEST_PATH, needs("public"), async (c) => {
    const { kind } = askSchema.parse(await c.req.json());
    c.header("Cache-Control", "no-store");
    return c.json((await access.requestAccess.ask(kind)) satisfies Asked);
  });
  const mayCollect = onceEvery(COLLECT_EVERY_MS / 2);
  app.post(`${ACCESS_REQUEST_PATH}/collect`, needs("public"), async (c) => {
    const { secret } = collectSchema.parse(await c.req.json());
    if (!mayCollect(secret)) {
      return c.json({ error: "Ask less often." }, 429);
    }
    const issued = await access.requestAccess.collect(secret);
    c.header("Cache-Control", "no-store");
    return c.json({ key: issued?.token ?? null } satisfies Collected);
  });

  app.post(`${ACCESS_REQUEST_PATH}/look`, needs("person"), async (c) => {
    const { code } = codeSchema.parse(await c.req.json());
    const { holder } = await callerWith(gate, c.req.raw);
    const { kind, permissions } = await access.requestAccess.look(
      holder.key.id,
      code,
    );
    return c.json({
      kind,
      permissions,
      workspace: workspaceDir,
    } satisfies AccessToAllow);
  });
  app.post(`${ACCESS_REQUEST_PATH}/allow`, needs("person"), async (c) => {
    const { code, name, block } = allowSchema.parse(await c.req.json());
    const { holder } = await callerWith(gate, c.req.raw);
    await access.requestAccess.allow(holder.key.id, code, {
      name,
      limits: { lists: { allow: "everything", block } },
    });
    return c.json({ ok: true });
  });
}

async function callerWith(gate: Gate, request: Request) {
  const caller = await gate.enter(keyIn(request));
  // The key behind it is the one of the controller, and no role may end that.
  if (caller.actor.kind === "agent") {
    throw new RefusedError(403, "A role has no key of its own.");
  }
  return caller;
}

/** Whether the same thing was asked for long enough ago. It keeps nothing about older ones. */
function onceEvery(ms: number): (name: string) => boolean {
  const last = new Map<string, number>();
  return (name) => {
    const now = Date.now();
    for (const [other, at] of last) if (now - at >= ms) last.delete(other);
    if (last.has(name)) return false;
    last.set(name, now);
    return true;
  };
}

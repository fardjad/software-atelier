import type { Context } from "hono";
import type { OperationResult } from "../../../../../model/index.ts";

export function respond(c: Context, result: object, success: 200 | 201 = 200) {
  if ("kind" in result && "error" in result) {
    const { kind, ...body } = result;
    return c.json(
      body,
      kind === "not-found" ? 404 : kind === "conflict" ? 409 : 400,
    );
  }
  return c.json(result, success);
}

export async function respondToOperation(
  c: Context,
  work: Promise<OperationResult>,
) {
  try {
    const {
      conflicts: [first],
    } = await work;
    return first
      ? c.json({ error: first.reason }, 409)
      : c.json({ ok: true }, 201);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
}

import type { Context } from "hono";
import {
  changeBetween,
  HAS_VERSION,
  IS_CHANGE,
  VERSION,
} from "../protocol/changes.ts";

/** Enough for some tabs that show different initiatives, or that were away for a few changes. */
const KEPT = 8;

/**
 * Answers with what changed since the state that the browser has, or with everything if nobody
 * remembers that state. A browser that has the newest one gets almost nothing, also after a restart.
 */
export function createAnswerWithChanges(): (
  c: Context,
  state: object,
) => Response {
  const sent = new Map<string, string>();
  return (c, state) => {
    const text = JSON.stringify(state);
    // Only who got a state knows its name, because the name is made from all of it.
    const version = new Bun.CryptoHasher("sha256").update(text).digest("hex");
    sent.delete(version);
    sent.set(version, text);
    const [oldest] = sent.keys();
    if (sent.size > KEPT && oldest) sent.delete(oldest);

    c.header("Content-Type", "application/json");
    c.header(VERSION, version);
    const has = c.req.header(HAS_VERSION);
    const before = has === undefined ? undefined : sent.get(has);
    if (before === undefined) return c.body(text);
    c.header(IS_CHANGE, "1");
    return c.body(
      JSON.stringify(
        has === version
          ? null
          : changeBetween(JSON.parse(before), JSON.parse(text)),
      ),
    );
  };
}

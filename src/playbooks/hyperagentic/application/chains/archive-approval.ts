import { type Approval, resolveApproval } from "../../model/decisions/index.ts";

/**
 * Where the user decided to archive what is not ready, to take such a reason back, or to delete a
 * decision with its page. In the browser, they do it themselves.
 */
export function archiveApproval(
  ctx: Parameters<typeof resolveApproval>[1] & { readonly basis?: unknown },
  what: string,
): Approval {
  if (ctx.basis === undefined && ctx.origin !== "browser") {
    throw new Error(
      `Only the user decides to ${what}. Say where they did with \`--basis\`: {"kind":"comment","id":"..."}, {"kind":"question","id":"..."}, {"kind":"message"} for what they last typed to you in your console, or {"kind":"quote","quote":"..."}. Nothing was changed.`,
    );
  }
  return resolveApproval(ctx.basis ?? { kind: "button" }, ctx);
}

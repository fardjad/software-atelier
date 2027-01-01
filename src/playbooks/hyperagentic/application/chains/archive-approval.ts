import {
  type Approval,
  approvalSchema,
  resolveApproval,
} from "../../model/decisions/index.ts";

type Context = Parameters<typeof resolveApproval>[1] & {
  readonly basis?: unknown;
};

/**
 * Where the user decided to archive what is not ready, to take such a reason back, or to delete a
 * decision with its page. In the browser, they do it themselves. What they said about something
 * earlier does not count: not what is in `used`, and not what is older than `since`.
 */
export function archiveApproval(
  ctx: Context,
  what: string,
  {
    used = [],
    since = "",
  }: { readonly used?: readonly unknown[]; readonly since?: string } = {},
): Approval {
  if (ctx.basis === undefined && ctx.origin !== "browser") {
    throw new Error(
      `Only the user decides to ${what}. Say where they did with \`--basis\`: {"kind":"comment","id":"..."}, {"kind":"question","id":"..."}, {"kind":"message"} for what they last typed to you in your console, or {"kind":"quote","quote":"..."}. Nothing was changed.`,
    );
  }
  const approval = resolveApproval(ctx.basis ?? { kind: "button" }, ctx);
  const saidAt = saidAtIn(approval, ctx);
  const isUsed = used.some((other) => {
    const { data } = approvalSchema.safeParse(other);
    return (
      approval.id !== undefined &&
      data?.kind === approval.kind &&
      data.id === approval.id &&
      (data.at ?? "") >= saidAt
    );
  });
  if (isUsed || (approval.id !== undefined && saidAt < since)) {
    throw new Error(
      `The user said this about something earlier. Ask them again if you may ${what}. Nothing was changed.`,
    );
  }
  return approval;
}

/** When the user said it. An approval by a comment has the time at which somebody used it. */
function saidAtIn({ kind, id, at = "" }: Approval, { comments }: Context) {
  if (kind !== "comment") return at;
  const comment = comments.find((c) => c.id === id);
  return comment?.updatedAt ?? comment?.createdAt ?? at;
}

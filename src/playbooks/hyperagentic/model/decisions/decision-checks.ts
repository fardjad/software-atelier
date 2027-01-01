import type { Approval, Decision } from "./schemas.ts";

/** Why the user should look at a decision. */
export type DecisionCheck = "proposed" | "reported" | "missing";

/** Says why Atelier cannot be sure of an approval that the user has not confirmed. */
export function doubtAbout(approval: Approval): string | null {
  if (approval.confirmedAt) return null;
  if (approval.kind === "quote" || approval.answeredIn === "cli") {
    return "Reported by an agent. Check that you said this.";
  }
  return approval.kind === "question" && !approval.answeredIn
    ? "It is not known where this was answered. Check that you said this."
    : null;
}

export function checkNeededFor({
  status,
  approval,
  noWorkApproval,
  replacement,
}: Pick<
  Decision,
  "status" | "approval" | "noWorkApproval" | "replacement"
>): DecisionCheck | null {
  if (status === "proposed") return "proposed";
  if (status === "removed") return null;
  if (status === "replaced") {
    return replacement && doubtAbout(replacement.approval) ? "reported" : null;
  }
  if (!approval) return "missing";
  return doubtAbout(approval) || (noWorkApproval && doubtAbout(noWorkApproval))
    ? "reported"
    : null;
}

/**
 * The part of a decision that other artifacts build on. Accepting, confirming, or linking it does
 * not change what it says, so nothing that depends on it drifts.
 */
export function decisionContent(
  data: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const { title, verdict, rationale, problems, noWork } =
    data as Partial<Decision>;
  return {
    title,
    verdict,
    rationale,
    // Without them, a decision keeps the fingerprint that it had before these fields existed.
    ...(problems?.length ? { problems } : {}),
    ...(noWork ? { noWork } : {}),
  };
}

/** Why a decision cannot be applied, for operations that need an accepted one. */
export function whyNotAccepted(
  data: Readonly<Record<string, unknown>>,
): string | null {
  const { status, replacement, removal } = data as Partial<Decision>;
  if (status === "accepted") return null;
  if (status === "removed") {
    return `It was removed with the page "${removal?.page ?? ""}".`;
  }
  if (status !== "replaced") {
    return "It is only proposed. The user has to accept it first.";
  }
  return replacement?.by
    ? `It was replaced by ${replacement.by.join(", ")}. Use that instead.`
    : "It no longer applies.";
}

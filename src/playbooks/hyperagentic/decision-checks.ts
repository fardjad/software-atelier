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
  replacement,
}: Pick<
  Decision,
  "status" | "approval" | "replacement"
>): DecisionCheck | null {
  if (status === "proposed") return "proposed";
  if (status === "replaced") {
    return replacement && doubtAbout(replacement.approval) ? "reported" : null;
  }
  if (!approval) return "missing";
  return doubtAbout(approval) ? "reported" : null;
}

/**
 * The part of a decision that other artifacts build on. Confirming an old approval does not
 * change the decision, so nothing that depends on it drifts.
 */
export function decisionContent(
  data: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const { approval, replacement, ...rest } = data as Readonly<
    Record<string, unknown>
  > &
    Partial<Pick<Decision, "approval" | "replacement">>;
  if (replacement?.approval.confirmedAt) {
    const { confirmedAt: _, ...original } = replacement.approval;
    return decisionContent({
      ...data,
      replacement: { ...replacement, approval: original },
    });
  }
  if (!approval?.confirmedAt) return data;
  // The button is the whole approval if there was none before.
  if (approval.kind === "button") {
    return { ...rest, ...(replacement ? { replacement } : {}) };
  }
  const { confirmedAt: _, ...original } = approval;
  return { ...data, approval: original };
}

/** Why a decision cannot be applied, for operations that need an accepted one. */
export function whyNotAccepted(
  data: Readonly<Record<string, unknown>>,
): string | null {
  const { status, replacement } = data as Partial<Decision>;
  if (status === "accepted") return null;
  if (status !== "replaced") {
    return "It is only proposed. The user has to accept it first.";
  }
  return replacement?.by
    ? `It was replaced by ${replacement.by.join(", ")}. Use that instead.`
    : "It no longer applies.";
}

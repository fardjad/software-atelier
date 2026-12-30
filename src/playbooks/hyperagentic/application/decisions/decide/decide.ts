import {
  type Decision,
  pagesWithEarlierVersion,
} from "../../../model/decisions/index.ts";
import type { DecideAtelier } from "./ports/atelier.ts";

export interface AcceptanceInput {
  revision?: string;
  apply?: boolean;
  agent?: string;
  expectedPages?: readonly string[];
}

export async function acceptDecision(
  atelier: DecideAtelier,
  id: string,
  { revision, apply, agent, expectedPages }: AcceptanceInput,
) {
  if (!revision) {
    return { error: "Say which revision you accept", kind: "invalid" as const };
  }
  const decision = await atelier.getRecord("decisions", id);
  if (!decision)
    return { error: `Decision "${id}" not found`, kind: "not-found" as const };
  return atelier.runExclusive(async () => {
    if (!apply && expectedPages !== undefined) {
      const snap = await atelier.getSnapshot();
      const current = pagesWithEarlierVersion(id, {
        tasks: snap.signals.flatMap((s) => s.tasks),
        pages: snap.pages,
        drift: snap.drift,
      });
      const same =
        current.length === expectedPages.length &&
        current.every((slug) => expectedPages.includes(slug));
      if (!same) {
        return {
          error:
            "The pages that would be corrected changed. Check the updated list before you accept.",
          kind: "conflict" as const,
        };
      }
    }
    const saved = await atelier.upsertRecord(
      "decisions",
      { ...decision.data, status: "accepted", approval: { kind: "button" } },
      id,
      { ifRevision: revision },
    );
    // Accept alone only corrects pages that already have an earlier version.
    await atelier.runOperation("request-decision-task", {
      decision: id,
      earlierOnly: !apply,
      ...(agent ? { agent } : {}),
    });
    return saved;
  });
}

export const correctDecision = (
  atelier: Pick<DecideAtelier, "runOperation">,
  id: string,
  agent: string | undefined,
) =>
  atelier.runOperation("request-decision-task", {
    decision: id,
    earlierOnly: true,
    ...(agent ? { agent } : {}),
  });

export async function confirmDecision(
  atelier: Pick<DecideAtelier, "getRecord" | "upsertRecord">,
  id: string,
  revision: string | undefined,
) {
  if (!revision) {
    return {
      error: "Say which revision you confirm",
      kind: "invalid" as const,
    };
  }
  const decision = await atelier.getRecord("decisions", id);
  if (!decision)
    return { error: `Decision "${id}" not found`, kind: "not-found" as const };
  const { status, approval, noWorkApproval, replacement } =
    decision.data as unknown as Decision;
  if (status === "proposed") {
    return { error: "Accept this decision first", kind: "conflict" as const };
  }
  const confirmedAt = new Date().toISOString();
  const confirmed =
    status === "replaced" && replacement
      ? {
          replacement: {
            ...replacement,
            approval: { ...replacement.approval, confirmedAt },
          },
        }
      : {
          approval: { kind: "button", ...approval, confirmedAt },
          ...(noWorkApproval
            ? { noWorkApproval: { ...noWorkApproval, confirmedAt } }
            : {}),
        };
  return await atelier.upsertRecord(
    "decisions",
    { ...decision.data, ...confirmed },
    id,
    { ifRevision: revision },
  );
}

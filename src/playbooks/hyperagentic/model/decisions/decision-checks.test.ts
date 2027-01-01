import { expect, test } from "bun:test";
import { checkNeededFor } from "./decision-checks.ts";
import type { Approval } from "./schemas.ts";

test("the user has to look at a decision until each of its approvals is confirmed", () => {
  const reported: Approval = { kind: "quote", quote: "Yes" };
  const confirmed = { ...reported, confirmedAt: "2026-01-01T00:00:00.000Z" };
  const accepted = (approval: Approval, noWorkApproval: Approval) =>
    checkNeededFor({ status: "accepted", approval, noWorkApproval });
  expect(accepted(reported, confirmed)).toBe("reported");
  expect(accepted(confirmed, reported)).toBe("reported");
  expect(accepted(confirmed, confirmed)).toBeNull();
});

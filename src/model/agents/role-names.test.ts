import { describe, expect, test } from "bun:test";
import { findRoleId, helperToolName, renamedRoles } from "./role-names.ts";

const roles = [
  "assistant",
  "rfc.editor",
  "translations.editor",
  "translations.translator",
].map((id) => ({ id }));

describe("the role that code means", () => {
  test("is its own first, and then the one of the Playbook", () => {
    expect(findRoleId(roles, "editor", "translations")).toBe(
      "translations.editor",
    );
    expect(findRoleId(roles, "editor", "reviews")).toBe("rfc.editor");
    expect(findRoleId(roles, "translator")).toBe("translations.translator");
  });

  test("can be of Core, and can have its whole name", () => {
    expect(findRoleId(roles, "assistant", "rfc")).toBe("assistant");
    expect(findRoleId(roles, "translations.editor", "rfc")).toBe(
      "translations.editor",
    );
  });

  test("is unknown if no role is called so", () => {
    expect(findRoleId(roles, "critic")).toBeUndefined();
    expect(findRoleId(roles, "critic.editor")).toBeUndefined();
  });
});

test("an old name moves only to the one role that it can mean", () => {
  expect(
    renamedRoles(
      roles.map((r) => r.id),
      ["assistant", "editor", "translator", "critic", "rfc.editor"],
    ),
  ).toEqual([{ from: "translator", to: "translations.translator" }]);
});

test("the tool for a role has a name that models accept", () => {
  expect(helperToolName("my-notes.fact-checker")).toMatch(
    /^[A-Za-z0-9_-]{1,64}$/,
  );
});

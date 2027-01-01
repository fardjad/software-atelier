import { expect, test } from "bun:test";
import {
  autoRoleFor,
  CORE_ROLES,
  extendRoleCatalog,
} from "../../../../model/index.ts";
import { HYPERAGENTIC_ROLES } from "./roles.ts";

test("Auto gives each kind of work to the role that fits it", () => {
  const catalog = extendRoleCatalog(CORE_ROLES, HYPERAGENTIC_ROLES, "h");
  for (const [role, actions] of [
    [
      "h.editor",
      [
        ...["comment", "reconcile", "update-page", "check-measures"],
        ...["apply-decision", "record-choice"],
      ],
    ],
    ["h.implementer", ["self-dev-edit", "update-tests"]],
    ["h.architect", ["grill", "answer-question"]],
    ["h.researcher", ["fetch-source"]],
    ["assistant", ["chat"]],
  ] as const) {
    for (const action of actions) {
      expect([action, autoRoleFor(catalog, action)]).toEqual([action, role]);
    }
  }
});

import { expect, test } from "bun:test";
import { formatNavigationUrl, parseNavigationUrl } from "./navigation.ts";

test("agent covers have shareable URLs without changing settings or instance routes", () => {
  const cover = {
    phase: "",
    view: { kind: "agents", roleId: "a/b" },
  } as const;
  expect(formatNavigationUrl(cover)).toBe("/agents/by-id/a%2Fb");
  expect(parseNavigationUrl("/agents/by-id/a%2Fb")).toEqual(cover);
  expect(parseNavigationUrl("/agents/settings/researcher")?.view).toEqual({
    kind: "agents",
    section: "settings",
    roleId: "researcher",
  });
  expect(parseNavigationUrl("/agents/instances/researcher-1")?.view).toEqual({
    kind: "agents",
    instanceId: "researcher-1",
  });
});

import { afterEach, expect, test } from "bun:test";
import { fetchSnapshot } from "./api.ts";
import {
  addressInInitiative,
  addressOfPageLink,
  currentAddress,
  currentPath,
  hrefOf,
} from "./browser-address.ts";
import { setShownInitiative } from "./shown-initiative.ts";

const NAMES = ["window", "__ATELIER_STATIC__"] as const;
const before = NAMES.map((name) =>
  Object.getOwnPropertyDescriptor(globalThis, name),
);
/** Sets something that only a browser has. */
const setGlobal = (name: (typeof NAMES)[number], value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true });

afterEach(() => {
  setShownInitiative(null);
  NAMES.forEach((name, i) => {
    Reflect.deleteProperty(globalThis, name);
    const own = before[i];
    if (own) Object.defineProperty(globalThis, name, own);
  });
});

test("the address of a published export is in its query, so a subfolder works", () => {
  setGlobal("__ATELIER_STATIC__", { snapshot: {} });
  for (const [path, view] of [
    ["", { kind: "initiative-home" }],
    ["/agents/by-id/a%2Fb", { kind: "agents", roleId: "a/b" }],
  ] as const) {
    const href = hrefOf(`/initiatives/x${path}#part`);
    const location = new URL(href, "http://localhost/some/folder/");
    expect(location.pathname).toBe("/some/folder/");
    setGlobal("window", { location });
    expect(currentAddress()).toEqual({
      phase: "",
      view,
      initiative: "x",
      anchor: "part",
    });
    expect(currentPath()).toBe(`/initiatives/x${path}`);
  }
});

test("a link of a published export names its initiative", async () => {
  const initiative = { id: "x", title: "X", createdAt: "2026-06-01" };
  setGlobal("__ATELIER_STATIC__", { snapshot: { initiative } });
  await fetchSnapshot();
  expect(addressInInitiative("/views/terms")).toBe(
    "/initiatives/x/views/terms",
  );
});

test("a link to a page has an address in every text", () => {
  setShownInitiative("first");
  expect(addressOfPageLink("page:goals")).toBe(
    "/initiatives/first/pages/goals",
  );
  for (const other of ["https://example.com/page:x", "/pages/x", undefined]) {
    expect(addressOfPageLink(other)).toBeNull();
  }
});

import { describe, expect, test } from "bun:test";
import type { Iteration } from "../../model/index.ts";
import {
  formatAddress,
  type PhaseViewTarget,
  parseAddress,
  resolveNavigationState,
} from "./navigation.ts";

const VIEWS: Readonly<Record<string, PhaseViewTarget>> = {
  "": { kind: "initiative-home" },
  "/pages/goals": { kind: "page", slug: "goals" },
  "/views/glossary": { kind: "sidebar-view", viewId: "glossary" },
  "/impact": { kind: "impact" },
  "/agents": { kind: "agents" },
  "/agents/costs": { kind: "agents", section: "costs" },
  "/agents/by-id/a%2Fb": { kind: "agents", roleId: "a/b" },
  "/agents/settings/own.writer": {
    kind: "agents",
    section: "settings",
    roleId: "own.writer",
  },
  "/agents/instances/writer-1": { kind: "agents", instanceId: "writer-1" },
  "/agents/tasks/sig-1.2": { kind: "agents", taskId: "sig-1.2" },
  "/iterations": { kind: "iterations" },
  "/iterations/iter-1": { kind: "iterations", iterationId: "iter-1" },
  "/iterations/iter-1/pages/goals": {
    kind: "iterations",
    iterationId: "iter-1",
    pageSlug: "goals",
  },
  "/iterations/iter-1/phases/first": {
    kind: "iterations",
    iterationId: "iter-1",
    iterationPhase: "first",
  },
};

describe("an address", () => {
  test("names the initiative and what is shown", () => {
    for (const [path, view] of Object.entries(VIEWS)) {
      const address = `/initiatives/payment-api${path}`;
      expect(formatAddress({ phase: "", view }, "payment-api")).toBe(address);
      expect(parseAddress(address)).toEqual({
        phase: "",
        view,
        initiative: "payment-api",
      });
    }
  });

  test("names a phase, and a place in it", () => {
    const state = {
      phase: "first",
      view: { kind: "phase-cover", phase: "first" },
      anchor: "a b",
    } as const;
    expect(formatAddress(state, "x")).toBe("/initiatives/x/phases/first#a%20b");
    expect(parseAddress("/initiatives/x/phases/first", "#a%20b")).toEqual({
      ...state,
      initiative: "x",
    });
  });

  test("of the documentation belongs to no initiative", () => {
    const view = { kind: "docs", docPath: "docs/a b.md" } as const;
    expect(formatAddress({ phase: "", view }, "x")).toBe("/docs/docs/a%20b.md");
    expect(parseAddress("/docs/docs/a%20b.md")).toEqual({ phase: "", view });
  });

  test("of anything else has to name an initiative", () => {
    for (const path of ["/pages/goals", "/archive", "/initiatives", "/x"]) {
      expect(parseAddress(path)).toBeNull();
    }
  });
});

test("a page that is only in iterations opens in the newest one", () => {
  const page = { slug: "goals", title: "Goals", summary: "", body: "" };
  const iteration = (number: number, slug: string) => ({
    id: `iter-${number}`,
    number,
    closedAt: "",
    summary: "",
    pagesByPhase: { first: [{ ...page, slug }] },
  });
  const viewOf = (slug: string) =>
    resolveNavigationState(
      { phase: "", view: { kind: "page", slug } },
      {
        initiative: { enabledPhases: ["first"] },
        pages: [],
        iterations: [
          iteration(2, "goals"),
          iteration(3, "other"),
          iteration(1, "goals"),
        ] as unknown as readonly Iteration[],
      },
    ).view;
  expect(viewOf("goals")).toEqual({
    kind: "iterations",
    iterationId: "iter-2",
    pageSlug: "goals",
  });
  expect(viewOf("deleted")).toEqual({ kind: "initiative-home" });
});

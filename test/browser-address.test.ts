import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  formatAddress,
  type PhaseViewTarget,
  parseAddress,
  resolveNavigationState,
} from "../src/infrastructure/shared/navigation.ts";
import { createAtelierApp } from "../src/infrastructure/web-server/server.ts";
import {
  fetchSnapshot,
  openInitiative,
} from "../src/infrastructure/web-ui/api.ts";
import {
  addressOfPageLink,
  currentAddress,
  currentPath,
  hrefOf,
} from "../src/infrastructure/web-ui/browser-address.ts";
import { setShownInitiative } from "../src/infrastructure/web-ui/shown-initiative.ts";
import type { Iteration } from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";

const VIEWS: Readonly<Record<string, PhaseViewTarget>> = {
  "": { kind: "initiative-home" },
  "/pages/goals": { kind: "page", slug: "goals" },
  "/views/glossary": { kind: "sidebar-view", viewId: "glossary" },
  "/impact": { kind: "impact" },
  "/agents": { kind: "agents" },
  "/agents/costs": { kind: "agents", section: "costs" },
  "/agents/by-id/a%2Fb": { kind: "agents", roleId: "a/b" },
  "/agents/settings/editor": {
    kind: "agents",
    section: "settings",
    roleId: "editor",
  },
  "/agents/instances/editor-1": { kind: "agents", instanceId: "editor-1" },
  "/agents/tasks/sig-1.2": { kind: "agents", taskId: "sig-1.2" },
  "/iterations": { kind: "iterations" },
  "/iterations/iter-1": { kind: "iterations", iterationId: "iter-1" },
  "/iterations/iter-1/pages/goals": {
    kind: "iterations",
    iterationId: "iter-1",
    pageSlug: "goals",
  },
  "/iterations/iter-1/phases/plan": {
    kind: "iterations",
    iterationId: "iter-1",
    iterationPhase: "plan",
  },
};

const restore: (() => void)[] = [];
/** Sets something that only a browser has. */
function setGlobal(name: string, value: unknown): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
  restore.push(() => {
    Reflect.deleteProperty(globalThis, name);
    if (before) Object.defineProperty(globalThis, name, before);
  });
}
const openAt = (address: string) =>
  setGlobal("window", { location: new URL(address, "http://localhost") });
afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
});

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
    const cover = { kind: "phase-cover", phase: "plan" } as const;
    expect(
      formatAddress({ phase: "plan", view: cover, anchor: "a b" }, "x"),
    ).toBe("/initiatives/x/phases/plan#a%20b");
    expect(parseAddress("/initiatives/x/phases/plan", "#a%20b")).toEqual({
      phase: "plan",
      view: cover,
      initiative: "x",
      anchor: "a b",
    });
  });

  test("of the documentation belongs to no initiative", () => {
    const view = { kind: "docs", docPath: "docs/a b.md" } as const;
    expect(formatAddress({ phase: "", view }, "x")).toBe("/docs/docs/a%20b.md");
    expect(parseAddress("/docs/docs/a%20b.md")).toEqual({ phase: "", view });
  });

  test("without the initiative is not one of Atelier any more", () => {
    for (const path of ["/pages/goals", "/archive", "/initiatives", "/x"]) {
      expect(parseAddress(path)).toBeNull();
    }
  });

  test("is in the query of a published export, so a subfolder works", () => {
    setGlobal("__ATELIER_STATIC__", { snapshot: {} });
    for (const [path, view] of Object.entries(VIEWS)) {
      const href = hrefOf(`/initiatives/x${path}#part`);
      openAt(new URL(href, "http://localhost/some/folder/").href);
      expect(window.location.pathname).toBe("/some/folder/");
      expect(currentAddress()).toEqual({
        phase: "",
        view,
        initiative: "x",
        anchor: "part",
      });
      expect(currentPath()).toBe(`/initiatives/x${path}`);
    }
  });
});

describe("a tab", () => {
  async function withServer(
    run: (useCases: UseCases) => Promise<void>,
  ): Promise<void> {
    const workspaceDir = await mkdtemp(join(tmpdir(), "atelier-address-"));
    const useCases = createTestUseCases(
      new FilesystemRepository(workspaceDir, EMBEDDED_PLAYBOOK_BUNDLES),
      new InMemoryEventBus(),
    );
    const app = createAtelierApp({
      useCases,
      events: new InMemoryEventBus(),
      workspaceDir,
      port: 0,
      selfDev: false,
    });
    setGlobal("fetch", (path: string, init?: RequestInit) =>
      app.request(`http://localhost${path}`, init),
    );
    try {
      await useCases.manageInitiatives.createInitiative({ title: "First" });
      await useCases.manageInitiatives.createInitiative({ title: "Second" });
      await run(useCases);
    } finally {
      setShownInitiative(null);
      await rm(workspaceDir, { recursive: true, force: true });
    }
  }
  const shownFor = async (address: string) => {
    openAt(address);
    return (await fetchSnapshot(currentAddress()?.initiative)).initiative.id;
  };

  test("shows the initiative in the address, whichever is open", () =>
    withServer(async (useCases) => {
      expect(await shownFor("/")).toBe("second");
      expect(await shownFor("/initiatives/first/pages/x")).toBe("first");
      await useCases.manageInitiatives.openInitiative("second");
      expect(await shownFor("/initiatives/first")).toBe("first");
      expect(await shownFor("/initiatives/second")).toBe("second");
    }));

  test("keeps its initiative in the documentation and after a reload", () =>
    withServer(async (useCases) => {
      const stored = new Map<string, string>();
      setGlobal("sessionStorage", {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value),
        removeItem: (key: string) => stored.delete(key),
      });
      expect(await shownFor("/initiatives/first")).toBe("first");
      await useCases.manageInitiatives.openInitiative("second");
      expect(await shownFor("/docs/docs/guide.md")).toBe("first");

      // A reload runs the code again, and only the storage of the tab stays.
      const url = new URL(
        "../src/infrastructure/web-ui/shown-initiative.ts",
        import.meta.url,
      ).href;
      const again: typeof import("../src/infrastructure/web-ui/shown-initiative.ts") =
        await import(`${url}?after-reload`);
      const [kept] = stored.values();
      expect(again.getShownInitiative()).toBe(kept ?? "");
      expect(again.getShownId()).toBe("first");
    }));

  test("says so if the initiative in the address is not there", () =>
    withServer(async (useCases) => {
      const initiatives = await useCases.manageInitiatives.listInitiatives();
      const first = initiatives.find((i) => i.id === "first");
      if (!first) throw new Error("There is no first initiative");
      await openInitiative(first);
      await useCases.manageInitiatives.deleteInitiative("first");
      await expect(shownFor("/initiatives/first")).rejects.toThrow("not found");
      setShownInitiative(null);
      expect(await shownFor("/")).toBe("second");
    }));
});

test("a page that is now in an iteration opens there, in the newest one", () => {
  const page = { slug: "goals", title: "Goals", summary: "", body: "" };
  const iteration = (number: number, slug: string) => ({
    id: `iter-${number}`,
    number,
    closedAt: "",
    summary: "",
    pagesByPhase: { discover: [{ ...page, slug }] },
  });
  const viewOf = (slug: string) =>
    resolveNavigationState(
      { phase: "", view: { kind: "page", slug } },
      {
        initiative: { enabledPhases: ["discover"] },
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

test("a link to a page has an address in every text", () => {
  setShownInitiative("first");
  expect(addressOfPageLink("page:goals")).toBe(
    "/initiatives/first/pages/goals",
  );
  for (const other of ["https://example.com/page:x", "/pages/x", undefined]) {
    expect(addressOfPageLink(other)).toBeNull();
  }
});

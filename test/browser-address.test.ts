import { afterEach, describe, expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  fetchSnapshot,
  openInitiative,
} from "../src/infrastructure/web-ui/api.ts";
import { currentAddress } from "../src/infrastructure/web-ui/browser-address.ts";
import { setShownInitiative } from "../src/infrastructure/web-ui/shown-initiative.ts";
import type { UseCases } from "./support/atelier.ts";
import { appOfSam } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { newWorkspace } from "./support/workspace.ts";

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

describe("a tab", () => {
  async function withServer(
    run: (useCases: UseCases) => Promise<void>,
  ): Promise<void> {
    const workspaceDir = newWorkspace();
    const useCases = openAsSam(workspaceDir, new InMemoryEventBus());
    const { app } = await appOfSam({
      useCases,
      events: new InMemoryEventBus(),
      workspaceDir,
      port: 0,
      selfDev: false,
    });
    setGlobal("fetch", (path: string, init?: RequestInit) =>
      app.request(`http://localhost${path}`, init),
    );
    // Another test of the same process can have shown one.
    setShownInitiative(null);
    try {
      await useCases.manageInitiatives.createInitiative({ title: "First" });
      await useCases.manageInitiatives.createInitiative({ title: "Second" });
      await run(useCases);
    } finally {
      setShownInitiative(null);
    }
  }
  const shownFor = async (address: string) => {
    openAt(address);
    return (await fetchSnapshot(currentAddress()?.initiative)).initiative.id;
  };

  test("shows the initiative in the address, whichever is open", () =>
    withServer(async (useCases) => {
      await useCases.manageInitiatives.openInitiative("second");
      expect(await shownFor("/")).toBe("second");
      expect(await shownFor("/initiatives/first/pages/x")).toBe("first");
      await useCases.manageInitiatives.openInitiative("first");
      expect(await shownFor("/initiatives/second")).toBe("second");
    }));

  test("keeps its initiative in the documentation", () =>
    withServer(async (useCases) => {
      expect(await shownFor("/initiatives/first")).toBe("first");
      await useCases.manageInitiatives.openInitiative("second");
      expect(await shownFor("/docs/docs/guide.md")).toBe("first");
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

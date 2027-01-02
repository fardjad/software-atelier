/** What tests and the processes that they start both need. */
import type { ControllerTimes } from "../../src/infrastructure/controller/controller.ts";
import {
  createModelAccesses,
  type ModelAccesses,
} from "../../src/infrastructure/controller/model-access.ts";
import type { ControllerSetup } from "../../src/infrastructure/protocol/controller.ts";

/** An access with one key for a simulated service, which the test can replace. */
export const accessTo =
  (address: string, key = "sk-test", ownKeys: Record<string, string> = {}) =>
  (_setup: ControllerSetup, onChange: () => void): ModelAccesses => {
    const save = (key: string) =>
      JSON.stringify({ address, source: "key", key });
    const saved = new Map([
      ["models", save(key)],
      ...Object.entries(ownKeys).map(
        ([agent, own]) => [`models/${agent}`, save(own)] as const,
      ),
    ]);
    return createModelAccesses({
      store: {
        get: async (name) => saved.get(name) ?? null,
        set: async () => {},
        delete: async () => {},
      },
      suppliers: {
        names: () => [],
        supply: async () => ({ key: "" }),
      },
      onChange,
      log: () => {},
    });
  };

/** Real instances need more time than those that a test plays. */
export const SLOWER: Partial<ControllerTimes> = {
  claimForMs: 3000,
  renewMs: 500,
  marginMs: 600,
  activeMs: 2000,
  interruptMs: 3000,
};

/**
 * For instances in processes of their own, which have the real time. Nobody renews their claim while
 * the time of the test stands still, so it has to be longer than any test waits.
 */
export const LONG_CLAIMS: Partial<ControllerTimes> = {
  ...SLOWER,
  claimForMs: 120_000,
};

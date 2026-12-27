/** What tests and the processes that they start both need. */
import type { ControllerTimes } from "../infrastructure/agents/controller.ts";
import {
  createModelAccesses,
  type ModelAccesses,
} from "../infrastructure/agents/model-access.ts";
import type { ControllerSetup } from "../infrastructure/agents/protocol.ts";

/** An access with one key for a simulated service, which the test can replace. */
export const accessTo =
  (address: string, key = "sk-test") =>
  (setup: ControllerSetup, onChange: () => void): ModelAccesses => {
    const saved = JSON.stringify({ address, source: "key", key });
    return createModelAccesses({
      initiativeId: setup.initiativeId,
      store: {
        get: async (name) => (name === setup.initiativeId ? saved : null),
        set: async () => {},
        delete: async () => {},
      },
      suppliers: {
        names: () => [],
        version: async () => "",
        supply: async () => ({ key: "" }),
      },
      onChange,
      log: () => {},
    });
  };

/** Real instances need more time than those that a test plays. */
export const SLOWER: Partial<ControllerTimes> = {
  leaseMs: 3000,
  renewMs: 500,
  marginMs: 600,
  activeMs: 2000,
  interruptMs: 3000,
};

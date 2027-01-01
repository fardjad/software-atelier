/** `atelier` on the machine of a test, with the password store that its first argument says. */
import { trialMachine } from "../../scripts/trial-machine.ts";
import { startCli } from "../../src/cli.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";

const [store, folder = "", ...args] = process.argv.slice(2);
const machine = trialMachine(folder, { passwordStore: store !== "missing" });
const isLocked = () => Promise.reject(new Error("The store is locked."));
await startCli(args, {
  playbooks: EMBEDDED_PLAYBOOK_BUNDLES,
  machine:
    store === "locked"
      ? {
          ...machine,
          secrets: { get: isLocked, set: isLocked, delete: isLocked },
        }
      : machine,
});

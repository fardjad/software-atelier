/** `atelier` with the machine of a test, whose folder is the first argument. */
import { trialMachine } from "../../scripts/trial-machine.ts";
import { startCli } from "../../src/cli.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";

const [folder = "", ...args] = process.argv.slice(2);
await startCli(args, {
  playbooks: EMBEDDED_PLAYBOOK_BUNDLES,
  machine: trialMachine(folder),
});

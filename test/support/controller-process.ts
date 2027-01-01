/** A controller in a process of its own, so that a test can kill it. */
import { linkToApp } from "../../src/infrastructure/controller/app-link.ts";
import { createController } from "../../src/infrastructure/controller/controller.ts";
import { createStartInstance } from "../../src/infrastructure/controller/instance-process.ts";
import { accessTo, SLOWER } from "./agent-setup.ts";

const [url = "", initiativeId = "", address = "", key = ""] =
  process.argv.slice(2);
const app = linkToApp({
  find: async () => ({ url, key }),
  initiativeId,
  controllerId: crypto.randomUUID(),
  hear: (name, data) => controller.hear(name, data),
  onConnection: (connected) => controller.onConnection(connected),
  onRefused: () => process.exit(1),
});
const access = accessTo(address);
const controller = createController({
  app,
  startInstance: createStartInstance(),
  access: (setup) => access(setup, () => controller.hear("access", null)),
  times: SLOWER,
  log: console.log,
});

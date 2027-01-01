/** Another web app on the same machine, for tests of what two of them do at once. */
import { join } from "node:path";
import { trialMachine } from "../../scripts/trial-machine.ts";
import { createAccess } from "../../src/infrastructure/shared/access.ts";
import { CORE_PERMISSIONS } from "../../src/model/index.ts";
import { NO_ROLES, swap } from "./access.ts";

const [
  folder = "",
  workspace = "",
  now = "",
  action = "",
  value = "",
  id = "",
] = Bun.argv.slice(2);
const access = createAccess({
  ...trialMachine(folder),
  workspace,
  workspaceDir: join(folder, "project", ".atelier"),
  permissions: () => CORE_PERMISSIONS,
  roles: NO_ROLES,
  now: () => new Date(now),
});
await access.signingKey.open();
console.log("ready");
for await (const _line of console) break;
if (action === "swap") {
  await swap(access, value, "Sam").then(
    () => console.log("swapped"),
    (err: Error) => console.log(err.name),
  );
} else {
  // Changes the registry many times while another process ends a key in it.
  for (let i = 0; i < 30; i++) {
    await access.manageKeys.change(value, id, { name: `Name ${i}` });
  }
  console.log("changed");
}

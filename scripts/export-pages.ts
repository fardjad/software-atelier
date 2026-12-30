/**
 * Exports a workspace where nobody runs its web app, such as in CI: starts one on a free port,
 * exports, and stops it. A web app that runs already is used, and keeps running.
 */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { findWebApp } from "../src/infrastructure/shared/web-app.ts";

const { values } = parseArgs({
  options: {
    workspace: { type: "string", default: ".atelier" },
    out: { type: "string", default: "dist/pages" },
  },
});
const workspace = resolve(values.workspace);

const atelier = (...args: readonly string[]) =>
  Bun.spawn(
    [
      ...[process.execPath, "--no-env-file", "--config=/dev/null"],
      join(import.meta.dir, "../src/bin.ts"),
      ...[...args, "--workspace", workspace],
    ],
    { stdout: "inherit", stderr: "inherit" },
  );

let web: Bun.Subprocess | undefined;
async function stopWebApp() {
  web?.kill();
  await web?.exited;
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, async () => {
    await stopWebApp();
    process.exit(1);
  });
}

try {
  if (!(await findWebApp(workspace))) {
    web = atelier("serve", "--port", "0");
    while (!(await findWebApp(workspace))) {
      if (web.exitCode !== null) throw new Error("The web app did not start.");
      await Bun.sleep(100);
    }
  }
  process.exitCode = await atelier("export", "--out", resolve(values.out))
    .exited;
} finally {
  await stopWebApp();
}

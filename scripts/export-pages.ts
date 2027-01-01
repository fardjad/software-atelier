/**
 * Exports a workspace as a website where nobody can sign in, such as in CI. It only reads the
 * workspace, so a web app that runs for it goes on.
 */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    workspace: { type: "string", default: ".atelier" },
    out: { type: "string", default: "dist/pages" },
    "allow-extensions": { type: "boolean", default: false },
  },
});

const { exited } = Bun.spawn(
  [
    ...[process.execPath, "--no-env-file", "--config=/dev/null"],
    join(import.meta.dir, "../src/bin.ts"),
    ...["serve", "--export", resolve(values.out)],
    ...["--workspace", resolve(values.workspace)],
    ...(values["allow-extensions"] ? ["--allow-extensions"] : []),
  ],
  { stdout: "inherit", stderr: "inherit" },
);
process.exitCode = await exited;

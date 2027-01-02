/**
 * Runs the tests with the real outside, which are in `test/real/`. Everything temporary goes into
 * one folder, which is deleted at the end, also what a program left there that a test started.
 * Use: bun run test:real [file...]
 */
import { mkdtemp } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { deleteFolder } from "../test/support/delete-folder.ts";

const root = join(import.meta.dir, "..");
const named = process.argv.slice(2);
const files =
  named.length > 0
    ? named
    : await Array.fromAsync(new Bun.Glob("test/real/*.real.ts").scan(root));
const folder = await mkdtemp(join(tmpdir(), "atelier-real-"));
// Ctrl+C also reaches the tests. They end first, and then the folder goes.
process.on("SIGINT", () => {});
try {
  const tests = Bun.spawn(
    [
      // Without the preload of the other tests, which keeps them away from everything real.
      ...[process.execPath, "--no-env-file", `--config=${devNull}`, "test"],
      ...["--parallel", "--no-isolate", "--timeout", "90000"],
      ...files.sort().map((file) => `./${file.replace(/^\.\//, "")}`),
    ],
    {
      cwd: root,
      env: { ...process.env, TMPDIR: folder, TEMP: folder, TMP: folder },
      stdio: ["inherit", "inherit", "inherit"],
    },
  );
  process.exitCode = await tests.exited;
} finally {
  await deleteFolder(folder).catch((error) => {
    if (process.platform !== "win32" || error.code !== "EBUSY") throw error;
    console.error(`A program that a test left behind still uses ${folder}`);
  });
}

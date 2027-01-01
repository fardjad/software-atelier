/**
 * Builds a program for trying out a change by hand. It keeps people, keys, and answers in a folder
 * of its own and not in your account, and reads no variable for that. Its password store is a file.
 *
 *   bun scripts/try-atelier.ts [--folder <dir>]
 *
 * A browser signs in
 * with the link that `serve` prints, a command with `auth request`, and the controller with the code
 * that it prints.
 */
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildTrialProgram } from "./trial-program.ts";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { values } = parseArgs({
  options: { folder: { type: "string" } },
});
const folder = resolve(values.folder ?? join(tmpdir(), "atelier-try"));

const program = await buildTrialProgram({
  repoRoot,
  name: "trial",
  programDir: folder,
  folder,
  passwordStore: true,
});
console.log(
  `${program}\nIt keeps everything in ${folder}. Delete this folder when you are done.`,
);

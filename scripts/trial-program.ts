/** Builds a program that keeps nothing in your account. Only the scripts beside this one use it. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { buildClient } from "../src/infrastructure/adapters/build-client.ts";
import { compileProgram } from "./compile-program.ts";
import { writeStandaloneEntries } from "./standalone-entries.ts";

/** Returns the path of the program. */
export async function buildTrialProgram(options: {
  readonly repoRoot: string;
  /** For the entries, so that two scripts can build at the same time. */
  readonly name: string;
  /** Where the program goes. */
  readonly programDir: string;
  /** Where the program keeps what another one keeps in your account. */
  readonly folder: string;
  /** False for a machine without one. Keys then only come from variables. */
  readonly passwordStore: boolean;
}): Promise<string> {
  const { repoRoot, name, programDir, folder, passwordStore } = options;
  await Promise.all([
    mkdir(join(folder, "pi"), { recursive: true }),
    mkdir(programDir, { recursive: true }),
    buildClient({ outDir: join(repoRoot, "dist/client"), production: true }),
  ]);
  const out = join(
    programDir,
    process.platform === "win32" ? "atelier.exe" : "atelier",
  );
  const { root, entries } = await writeStandaloneEntries(repoRoot, {
    name,
    machine: `trialMachine(${JSON.stringify(folder)}, ${JSON.stringify({ passwordStore })})`,
  });
  await compileProgram({ repoRoot, root, entries, out });
  return out;
}

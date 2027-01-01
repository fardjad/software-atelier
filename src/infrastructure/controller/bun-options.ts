/**
 * Bun loads the `.env` files and the `bunfig.toml` of the folder where it starts, before any code
 * of Atelier runs. The second one can run code of the project. These options turn that off, but
 * only for a program that starts with them.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";

export const BUN_OPTIONS = ["--no-env-file", `--config=${devNull}`] as const;

/** Bun ignores options that it does not know, so this tries them. */
async function optionsWork(): Promise<boolean> {
  const dir = await mkdtemp(join(tmpdir(), "atelier-options-"));
  try {
    await Promise.all([
      Bun.write(join(dir, ".env"), "ATELIER_PROBE=loaded\n"),
      Bun.write(join(dir, "bunfig.toml"), 'preload = ["./preload.ts"]\n'),
      Bun.write(
        join(dir, "preload.ts"),
        'process.env.ATELIER_PROBE = "loaded";\n',
      ),
      Bun.write(
        join(dir, "probe.ts"),
        'process.stdout.write(process.env.ATELIER_PROBE ?? "clean");\n',
      ),
    ]);
    const probe = Bun.spawn([process.execPath, ...BUN_OPTIONS, "probe.ts"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "ignore",
    });
    return (await new Response(probe.stdout).text()) === "clean";
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Why this process, or one that it starts, may have loaded files of the project. */
export async function bunOptionsProblem(
  given: readonly string[] = process.execArgv,
  /** Finds out whether Bun keeps to them. */
  doThey: () => Promise<boolean> = optionsWork,
): Promise<string | undefined> {
  // The standalone program was built with these options.
  if (getEmbeddedAssets()) return undefined;
  const hasConfig = given.some((option) =>
    [`--config=${devNull}`, "--config=/dev/null"].includes(option),
  );
  if (!given.includes("--no-env-file") || !hasConfig) {
    return `Bun may have loaded the .env files and the bunfig.toml of this folder. Start the controller with the installed atelier program, or with: bun ${BUN_OPTIONS.join(" ")} <path to src/bin.ts> controller`;
  }
  return (await doThey())
    ? undefined
    : `Bun ${Bun.version} cannot leave out the .env files and the bunfig.toml of a project. Install a newer version of Bun.`;
}

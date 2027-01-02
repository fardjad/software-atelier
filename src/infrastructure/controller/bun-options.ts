/**
 * Bun loads the `.env` files and the `bunfig.toml` of the folder where it starts, before any code
 * of Atelier runs. The second one can run code of the project. These options turn that off, but
 * only for a program that starts with them. The command from npm starts without `--config`, and
 * the documentation warns about it. Everything that Atelier starts itself has both.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";

export const BUN_OPTIONS = ["--no-env-file", `--config=${devNull}`] as const;

/** The scripts in `package.json` name this empty file, because they have one text for all systems. */
const NO_CONFIG = fileURLToPath(
  new URL("../../../scripts/no-config.toml", import.meta.url),
);

/** Whether this option has Bun read another file than usual, which can run code as well. */
function namesOtherConfig(option: string): boolean {
  if (!/^(--config|-c)(=|$)/.test(option)) return false;
  const path = option.slice(option.indexOf("=") + 1);
  return !(
    [devNull, "/dev/null"].includes(path) ||
    // Git Bash makes this out of `/dev/null`. On other systems it is a file of the project.
    (process.platform === "win32" && path.toLowerCase() === "nul") ||
    // A project can have a file with the same name, and that one does not count.
    resolve(path) === NO_CONFIG
  );
}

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
  if (!given.includes("--no-env-file") || given.some(namesOtherConfig)) {
    return `Bun may have loaded the .env files of this folder or other settings. Start the controller with the installed atelier program, or with: bun ${BUN_OPTIONS.join(" ")} <path to src/bin.ts> controller`;
  }
  return (await doThey())
    ? undefined
    : `Bun ${Bun.version} cannot leave out the .env files and the bunfig.toml of a project. Install a newer version of Bun.`;
}

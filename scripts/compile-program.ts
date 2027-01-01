import { chmod } from "node:fs/promises";

/** Compiles the entries of `writeStandaloneEntries` into one program. */
export async function compileProgram(options: {
  readonly repoRoot: string;
  readonly root: string;
  readonly entries: readonly string[];
  readonly out: string;
  /** Such as `bun-linux-x64`. Without it, for this system. */
  readonly target?: string;
}): Promise<void> {
  const { repoRoot, root, entries, out, target } = options;
  const build = Bun.spawn(
    [
      process.execPath,
      "build",
      "--compile",
      "--minify",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      // To find the packages that an extension imports, and what its settings call them.
      "--compile-autoload-package-json",
      "--compile-autoload-tsconfig",
      ...(target ? [`--target=${target}`] : []),
      "--outfile",
      out,
      "--root",
      root,
      ...entries,
    ],
    { cwd: repoRoot, stdout: "inherit", stderr: "inherit" },
  );
  const code = await build.exited;
  if (code !== 0) throw new Error(`Compiling ${out} failed (${code}).`);
  if (!target?.includes("windows")) await chmod(out, 0o755);
}

import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** Tells the process that started this one to start it again. */
const RESTART = 75;
const STARTED_BY = "ATELIER_LISTEN_STARTED_BY";

/** Changes when a file in the extensions folder is added, removed, or saved. */
export function extensionFilesVersion(workspaceDir: string): string {
  const files: string[] = [];
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      const { mtimeMs, size } = statSync(path);
      files.push(`${path}:${mtimeMs}:${size}`);
    }
  };
  try {
    visit(resolve(workspaceDir, "extensions"));
  } catch {
    // The folder does not exist, or a file disappeared. The next check sees the result.
  }
  return files.sort().join("\n");
}

/** True if the process that restarts this one is gone, so nobody reads the output any more. */
export function isAbandoned(): boolean {
  const parent = process.env[STARTED_BY];
  return parent !== undefined && process.ppid !== Number(parent);
}

/**
 * Runs the same command again in a new process and exits with its result. A module that failed
 * to load stays broken for the rest of a process, so loading it again here would not help.
 */
export async function restartProcess(): Promise<never> {
  if (process.env[STARTED_BY] !== undefined) process.exit(RESTART);

  const [, script = "", ...args] = process.argv;
  // In the standalone binary, the script is part of the executable.
  const isStandalone = /^(\/\$bunfs|[A-Z]:[\\/]~BUN)/i.test(script);
  const command = isStandalone
    ? [process.execPath, ...args]
    : [process.execPath, ...process.execArgv, script, ...args];

  let child: Bun.Subprocess | undefined;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      child?.kill(signal);
      process.exit(1);
    });
  }
  for (;;) {
    child = Bun.spawn(command, {
      stdio: ["inherit", "inherit", "inherit"],
      env: { ...process.env, [STARTED_BY]: String(process.pid) },
    });
    const code = await child.exited;
    if (code !== RESTART) process.exit(code);
  }
}

/** An MCP server that starts in three ways. Each one writes down the ids of its processes. */
import { chmod } from "node:fs/promises";
import { dirname, join } from "node:path";
import { BUN_OPTIONS } from "../../src/infrastructure/controller/bun-options.ts";

const isWindows = process.platform === "win32";

/** Bash, which on Windows is the one of Git. `bash` could be the one of WSL there. */
export function bashPath(): string {
  if (!isWindows) return "bash";
  const git = Bun.which("git");
  if (!git) throw new Error("Git is missing");
  return join(dirname(git), "..", "bin", "bash.exe");
}

/**
 * Prints the process id of a shell. Git Bash has ids of its own, and names the one of Windows here.
 * A shell becomes its last command, which has another id on Windows, so end with `:` to keep it.
 */
export const OWN_PID = "{ cat /proc/$$/winpid 2>/dev/null || echo $$; }";

const posix = (path: string) => path.replaceAll("\\", "/");

/** Writes the programs into `dir`. `pids` are the files that appear there once they run. */
export async function mcpStarts(dir: string) {
  const program = posix(join(import.meta.dir, "mcp-program.ts"));
  const source = async (name: string) => {
    const file = posix(join(dir, `${name}.ts`));
    await Bun.write(
      file,
      `await Bun.write(${JSON.stringify(posix(join(dir, `${name}.pid`)))}, String(process.pid));
await import(${JSON.stringify(program)});
`,
    );
    return [process.execPath, ...BUN_OPTIONS, file];
  };
  const quoted = (parts: readonly string[], mark: string) =>
    parts.map((part) => mark + part + mark).join(" ");

  const [command = "", ...args] = await source("direct");

  const wrapper = join(dir, isWindows ? "wrapped.cmd" : "wrapped");
  const wrapped = quoted(await source("wrapped"), '"');
  await Bun.write(
    wrapper,
    isWindows ? `@${wrapped}\r\n` : `#!/bin/sh\n${wrapped}\n`,
  );
  await chmod(wrapper, 0o755);

  const script = posix(join(dir, "script.sh"));
  const inScript = quoted(await source("script"), "'");
  await Bun.write(
    script,
    `cd "$(dirname "$0")"
sh -c '${OWN_PID} > helper.pid; sleep 300; :' >/dev/null 2>&1 </dev/null &
${OWN_PID} > shell.pid
${inScript}
`,
  );

  return {
    servers: {
      direct: { command, args },
      wrapped: { command: wrapper },
      script: { command: bashPath(), args: [script] },
    },
    pids: [
      "direct.pid",
      "wrapped.pid",
      "script.pid",
      "shell.pid",
      "helper.pid",
    ],
  };
}

/** Reads values of `mcp.json` in the way of Pi, which does not export its own reader. */
import { spawnSync } from "node:child_process";

const REFERENCE =
  /\$(?:([$!])|\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;

/**
 * `$NAME` and `${NAME}` stand for a variable, and `!command` for what the command prints. `$$` and
 * `$!` are a plain `$` and `!`. The errors never contain a value.
 */
export function readConfigValue(
  value: string,
  what: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (value.startsWith("!")) {
    const { status, stdout } = spawnSync(value.slice(1), {
      shell: true,
      encoding: "utf8",
      timeout: 10_000,
      stdio: ["ignore", "pipe", "ignore"],
      env: env as NodeJS.ProcessEnv,
    });
    const printed = status === 0 ? stdout.trim() : "";
    if (!printed) throw new Error(`The command for ${what} did not work`);
    return printed;
  }
  return value.replace(REFERENCE, (_match, plain, braced, bare) => {
    if (plain) return plain;
    const name: string = braced ?? bare;
    const found = env[name];
    if (!found) throw new Error(`${what} needs the variable ${name}`);
    return found;
  });
}

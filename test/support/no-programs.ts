/**
 * A test that starts a program is slow, and depends on what is installed. Each interface to one is
 * played in tests, and `test/real/` checks that the real one behaves the same.
 */
function refuse(
  command: readonly string[] | { readonly cmd: string[] },
): never {
  const [name] = "cmd" in command ? command.cmd : command;
  // As if it were not installed, which everything that can do without it has to handle.
  throw Object.assign(
    new Error(
      `Executable not found in $PATH: "${name}". Tests start no programs. Play it, or put the test in test/real/.`,
    ),
    { code: "ENOENT" },
  );
}

/** From now on, this process starts no other one, also not through `node:child_process`. */
export function refusePrograms(): void {
  const $ = () => refuse(["sh"]);
  Object.assign(Bun, { spawn: refuse, spawnSync: refuse, $ });
}

/** By name, because Bun can load this module once for the preload and once for a test. */
export const canStartPrograms = (): boolean => Bun.spawn.name !== refuse.name;

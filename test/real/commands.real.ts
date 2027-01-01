/** What the shell, Bun, and the MCP servers of this machine do, which other tests play. */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type BashOperations,
  createLocalBashOperations,
} from "@earendil-works/pi-coding-agent";
import { createMcpConnections } from "../../src/infrastructure/adapters/mcp/pi-connections.ts";
import {
  BUN_OPTIONS,
  bunOptionsProblem,
} from "../../src/infrastructure/controller/bun-options.ts";
import { shellQuote } from "../../src/infrastructure/shared/shell-quote.ts";
import { cleanUpAgents, cleanups } from "../support/agent-harness.ts";
import { playedShell } from "../support/played-shell.ts";

afterEach(cleanUpAgents);

test("a text with special characters is one word for a shell", () => {
  const text = "it's $HOME `x`";
  const { stdout } = Bun.spawnSync([
    "sh",
    "-c",
    `printf %s ${shellQuote(text)}`,
  ]);
  expect(stdout.toString()).toBe(text);
});

test("a played command prints, ends, and stops as a real one", async () => {
  const run = async (
    shell: BashOperations,
    command: string,
    options: { readonly timeout?: number; readonly signal?: AbortSignal } = {},
  ) => {
    let printed = "";
    const ended = await shell
      .exec(command, tmpdir(), {
        onData: (data) => {
          printed += data.toString();
        },
        ...options,
      })
      .then(
        ({ exitCode }) => exitCode,
        (error) => error.message,
      );
    return { printed, ended };
  };
  const played = playedShell((command) =>
    command.startsWith("sleep")
      ? { ends: "never" }
      : { prints: "half\n", ends: 3 },
  );
  const results = [];
  for (const shell of [createLocalBashOperations(), played]) {
    results.push([
      await run(shell, "echo half; exit 3"),
      await run(shell, "sleep 20", { timeout: 0.1 }),
      await run(shell, "sleep 20", { signal: AbortSignal.timeout(50) }),
    ]);
  }
  expect(results[0]).toEqual(results[1]);
  expect(results[0]?.map(({ ended }) => ended)).toEqual([
    3,
    "timeout:0.1",
    "aborted",
  ]);
});

test("Bun leaves out the files of a project with these options, and a controller without them ends", async () => {
  expect(await bunOptionsProblem([...BUN_OPTIONS])).toBeUndefined();
  const child = Bun.spawn(
    [process.execPath, "bin.ts", "controller", "--initiative", "x"],
    {
      cwd: join(import.meta.dir, "../../src"),
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  expect(await new Response(child.stderr).text()).toContain("--no-env-file");
  expect(await child.exited).toBe(1);
});

test("an MCP server that is a program says which tools it has", async () => {
  const home = await mkdtemp(join(tmpdir(), "atelier-mcp-"));
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const wiki = {
    command: process.execPath,
    args: [...BUN_OPTIONS, join(import.meta.dir, "../support/mcp-program.ts")],
  };
  await Bun.write(
    join(home, "mcp.json"),
    JSON.stringify({ mcpServers: { wiki } }),
  );
  const secrets = {
    get: async () => null,
    set: async () => {},
    delete: async () => {},
  };
  const connections = createMcpConnections({
    cwd: home,
    piDir: home,
    store: secrets,
    onChange: () => {},
    onLogin: () => {},
    log: () => {},
  });
  cleanups.push(async () => connections.stop());
  await connections.open(false);
  expect(connections.state()).toMatchObject([
    { name: "wiki", status: "connected", tools: ["search", "delete_page"] },
  ]);
});

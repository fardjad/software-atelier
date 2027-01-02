/** What the shell, Bun, and the MCP servers of this machine do, which other tests play. */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type BashOperations,
  createLocalBashOperations,
} from "@earendil-works/pi-coding-agent";
import { createMcpConnections } from "../../src/infrastructure/adapters/mcp/pi-connections.ts";
import {
  BUN_OPTIONS,
  bunOptionsProblem,
} from "../../src/infrastructure/controller/bun-options.ts";
import {
  commandsOfInstance,
  MARK_VARIABLE,
} from "../../src/infrastructure/shared/commands.ts";
import {
  serveCommand,
  shellNote,
  shellQuote,
} from "../../src/infrastructure/shared/shell-quote.ts";
import { cleanUpAgents, cleanups } from "../support/agent-harness.ts";
import { bashPath, mcpStarts } from "../support/mcp-starts.ts";
import { playedShell } from "../support/played-shell.ts";
import { isAlive } from "../support/stop-program.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

test("a text with special characters is one word for a shell", async () => {
  const text = "it's $HOME `x`";
  let printed = "";
  // Pi finds the shell of Git Bash on Windows, which is often not in the PATH.
  await createLocalBashOperations().exec(
    `printf %s ${shellQuote(text)}`,
    tmpdir(),
    {
      onData: (data) => {
        printed += data.toString();
      },
    },
  );
  expect(printed).toBe(text);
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
    // A shell that is stopped while it starts a program can complain about it.
    return typeof ended === "number" ? { printed, ended } : { ended };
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
      await run(shell, "sleep 2", { timeout: 0.1 }),
      await run(shell, "sleep 2", { signal: AbortSignal.timeout(50) }),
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

test("nothing is left of an MCP server after its tools are listed", async () => {
  const home = await mkdtemp(join(tmpdir(), "atelier-mcp-"));
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const { servers, pids } = await mcpStarts(home);
  await Bun.write(
    join(home, "mcp.json"),
    JSON.stringify({ mcpServers: servers }),
  );
  const connections = createMcpConnections({
    cwd: home,
    piDir: home,
    store: {
      get: async () => null,
      set: async () => {},
      delete: async () => {},
    },
    onChange: () => {},
    onLogin: () => {},
    log: () => {},
  });
  cleanups.push(async () => connections.stop());
  await connections.open(false);
  expect(connections.state().map((s) => s.status)).toEqual(
    Object.keys(servers).map(() => "connected" as const),
  );
  const started = await Promise.all(
    pids.map(async (name) => Number(await Bun.file(join(home, name)).text())),
  );
  expect(started.every((pid) => pid > 0)).toBe(true);
  await until("all of them ended", () => !started.some(isAlive));
});

test.if(process.platform === "win32")(
  "a printed command works in every shell of Windows that it names",
  async () => {
    const home = await mkdtemp(join(tmpdir(), "atelier-quotes-"));
    cleanups.push(() => rm(home, { recursive: true, force: true }));
    const program = join(home, "words.ts").replaceAll("\\", "/");
    await Bun.write(
      program,
      "console.log(JSON.stringify(process.argv.slice(2)))",
    );
    const SHELLS = {
      "cmd.exe": ["cmd", "/d", "/s", "/c"],
      PowerShell: ["powershell", "-NoProfile", "-Command"],
      "Git Bash": [bashPath(), "-c"],
    };
    for (const dir of [
      "C:\\my shop\\new\\.atelier",
      "C:\\it's",
      "D:\\",
      "\\\\nas\\my shop\\.atelier",
      "C:\\$HOME\\`x`",
      "C:\\%PATH%\\a b",
      "C:\\it's $HOME",
    ]) {
      const command = serveCommand(dir).replace(shellNote(dir), "");
      const note = shellNote(dir);
      for (const [shell, start] of Object.entries(SHELLS)) {
        if (note && !note.includes(shell)) continue;
        const script = command.replace("atelier", `bun ${program}`);
        const isCmd = shell === "cmd.exe";
        const child = Bun.spawn([...start, isCmd ? `"${script}"` : script], {
          stdout: "pipe",
          stderr: "pipe",
          windowsVerbatimArguments: isCmd,
        });
        const text = await new Response(child.stdout).text();
        const word = text ? JSON.parse(text).at(-1) : text;
        expect([shell, resolve(word)]).toEqual([shell, resolve(dir)]);
      }
    }
  },
  60_000,
);

test("an instance that ended pauses nothing any more", async () => {
  const mark = crypto.randomUUID();
  const start = (code: string) =>
    Bun.spawn([process.execPath, ...BUN_OPTIONS, "-e", code], {
      env: { ...process.env, [MARK_VARIABLE]: mark },
      stdout: "pipe",
    });
  const first = start("setTimeout(() => {}, 200)");
  const commands = commandsOfInstance(mark, first.pid);
  await first.exited;
  await commands.end();
  commands.freeze(true);
  // On Linux and macOS it has the same mark, and on Windows it can get the same job.
  const next = start("setTimeout(() => console.log('went on'), 600)");
  const ofNext = commandsOfInstance(crypto.randomUUID(), next.pid);
  cleanups.push(ofNext.end);
  expect(await new Response(next.stdout).text()).toContain("went on");
}, 10_000);

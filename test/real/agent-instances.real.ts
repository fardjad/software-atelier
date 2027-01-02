/** Controllers with real instances of Pi, and a service that plays the model. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUN_OPTIONS } from "../../src/infrastructure/controller/bun-options.ts";
import { createStartInstance } from "../../src/infrastructure/controller/instance-process.ts";
import type { InstanceSetup } from "../../src/infrastructure/protocol/controller.ts";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  LONG_CLAIMS,
  modelService,
  realInstances,
  SLOWER,
  setUpAgents,
} from "../support/agent-harness.ts";
import { mcpStarts, OWN_PID } from "../support/mcp-starts.ts";
import { finishCall } from "../support/model-service.ts";
import { LIMIT_MS } from "../support/patience.ts";
import { signInTo } from "../support/signed-in.ts";
import { isAlive } from "../support/stop-program.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

const bash = (command: string) => ({ tool: "bash", input: { command } });

const git = async (cwd: string, ...args: string[]) => {
  const child = Bun.spawn(["git", ...args], { cwd, stdout: "ignore" });
  expect(await child.exited).toBe(0);
};

/** Like `OWN_PID`, for the program that started the shell, which is not in the list of Git Bash. */
const PARENT_PID =
  process.platform === "win32"
    ? `powershell -NoProfile -Command "\\$id = $(cat /proc/$$/winpid); while ((\\$p = Get-CimInstance Win32_Process -Filter ProcessId=\\$id).Name -ne 'bun.exe') { \\$id = \\$p.ParentProcessId }; \\$id"`
    : "echo $PPID";

/** The process id that a command wrote into a file of the project. */
const pidIn = (project: string, name: string) =>
  until(name, async () => {
    const file = Bun.file(join(project, name));
    return (await file.exists()) ? Number(await file.text()) || null : null;
  });

describe("instances", () => {
  test(
    "starts without keys and settings that are not for it",
    async () => {
      // Only the lines that the test is about: the whole environment of a large
      // shell is longer than what an agent is shown, and would be cut.
      const service = modelService(({ messages, taskIds }) =>
        messages.at(-1)?.role === "user"
          ? bash(
              'env | grep -E "^OTHER=|terminal-key|dotenv-value|sk-test"; echo "end of env"',
            )
          : finishCall(taskIds),
      );
      const { project, comment, connect, taskOf } = await setUpAgents();
      await Bun.write(join(project, ".env"), "FROM_DOTENV=dotenv-value\n");
      await Bun.write(
        join(project, "bunfig.toml"),
        'preload = ["./preload.ts"]\n',
      );
      await Bun.write(
        join(project, "preload.ts"),
        `await Bun.write(${JSON.stringify(join(project, "ran.txt"))}, "ran");`,
      );
      const sent = await comment("Shorten the goals");
      connect(
        LONG_CLAIMS,
        accessTo(service.address),
        await realInstances({
          OPENROUTER_API_KEY: "terminal-key",
          ANTHROPIC_API_KEY: "terminal-key",
          ATELIER_MODEL_KEY: "terminal-key",
          OTHER: "kept",
        }),
      );
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      const env = service.requests[1]?.last ?? "";
      expect(env).toContain("end of env");
      expect(env).toContain("OTHER=kept");
      expect(env).not.toContain("terminal-key");
      expect(env).not.toContain("dotenv-value");
      expect(env).not.toMatch(/sk-test/);
      expect(existsSync(join(project, "ran.txt"))).toBe(false);
      expect(service.requests.every((r) => r.key === "sk-test")).toBe(true);
    },
    LIMIT_MS,
  );

  test(
    "ends its commands when you stop a task",
    async () => {
      // In a group of its own, as a server has that goes on in the background. Pi does not end it.
      const detached = `Bun.spawn(["sh", "-c", "${OWN_PID} > background.pid; sleep 60; :"], { detached: true }).unref()`;
      const service = modelService(({ messages, taskIds }) =>
        messages.at(-1)?.role === "user"
          ? bash(
              `"${process.execPath}" -e '${detached}' & ${OWN_PID} > shell.pid; sleep 60; :`,
            )
          : finishCall(taskIds),
      );
      const { project, connect, comment, taskOf, watch } = await setUpAgents();
      const tab = await watch();
      const sent = await comment(
        "Break it",
        "goals",
        "hyperagentic.implementer",
      );
      connect(LONG_CLAIMS, accessTo(service.address), await realInstances());
      const pids = [
        await pidIn(project, "background.pid"),
        await pidIn(project, "shell.pid"),
      ];
      expect(pids.every(isAlive)).toBe(true);
      tab.act({ type: "interrupt", instanceId: "implementer-1" });
      await until("stopped", async () => (await taskOf(sent))?.finishedAt);
      expect(pids.some(isAlive)).toBe(false);
      expect(await taskOf(sent)).toMatchObject({
        status: "closed",
        skipped: true,
      });
    },
    LIMIT_MS,
  );

  test(
    "ends with its commands when the controller is killed",
    async () => {
      const service = modelService(({ messages, taskIds, last }) =>
        messages.at(-1)?.role === "user"
          ? bash(
              `echo half > half.txt; ${PARENT_PID} > instance.pid; ${OWN_PID} > shell.pid; sleep 60; :`,
            )
          : finishCall(taskIds, "done", last),
      );
      const web = await setUpAgents({ onDisk: true });
      const {
        project,
        dir,
        url,
        initiativeId,
        localName,
        user,
        comment,
        taskOf,
      } = web;
      await git(project, "init", "-q");
      const sent = await comment(
        "Break it",
        "goals",
        "hyperagentic.implementer",
      );
      const controllerTmp = await mkdtemp(
        join(tmpdir(), "atelier-controller-tmp-"),
      );
      cleanups.push(() => rm(controllerTmp, { recursive: true, force: true }));
      const controller = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dir, "../support/controller-process.ts"),
          url(),
          initiativeId,
          service.address,
          (await signInTo(dir)).controller.token,
        ],
        {
          stdout: "ignore",
          stderr: "inherit",
          env: { ...process.env, TMPDIR: controllerTmp },
        },
      );
      cleanups.push(async () => controller.kill("SIGKILL"));
      const pids = [
        await pidIn(project, "instance.pid"),
        await pidIn(project, "shell.pid"),
      ];
      expect(pids.every(isAlive)).toBe(true);
      controller.kill("SIGKILL");
      await until("gone", () => !pids.some(isAlive));
      // You chose the implementer, so only a new instance of it gets the task.
      const next = "implementer-9";
      await user.manageInstances.setActiveAgents(localName, {
        roles: [{ id: "hyperagentic.implementer" }],
        instances: [next],
      });
      // Nobody renews the claim any more.
      await web.moveOn(SLOWER.claimForMs ?? 0);
      const mine = await web.untilLater("the task", () =>
        user.claimTasks.claimNext(undefined, undefined, undefined, {
          agent: "hyperagentic.implementer",
          instance: next,
          initiativeId,
        }),
      );
      expect(mine.tasks[0]?.id).toBe((await taskOf(sent))?.id);
      expect(mine.tasks[0]?.context).toContain("- half.txt");
    },
    LIMIT_MS,
  );

  test(
    "stands still with its commands while its claim could end",
    async () => {
      const service = modelService(({ messages, taskIds }) =>
        messages.at(-1)?.role === "user"
          ? bash(
              `${OWN_PID} > shell.pid; for i in $(seq 1 400); do echo $i > count.txt; sleep 0.02; done`,
            )
          : finishCall(taskIds),
      );
      const web = await setUpAgents();
      const { project, comment, connect, taskOf } = web;
      const sent = await comment("Count", "goals", "hyperagentic.implementer");
      const { controller } = connect(
        LONG_CLAIMS,
        accessTo(service.address),
        await realInstances(),
      );
      await pidIn(project, "shell.pid");
      const count = async () =>
        Number(await Bun.file(join(project, "count.txt")).text());
      await until("it counts", () =>
        Bun.file(join(project, "count.txt")).exists(),
      );
      await web.stopWeb();
      // Close to the end of the claim, but not after it.
      await web.moveOn((LONG_CLAIMS.claimForMs ?? 0) - 500);
      // Several of its steps long. A slow machine needs a moment until the signal is there.
      let before = await count();
      await until("it stands still", async () => {
        const earlier = before;
        await Bun.sleep(200);
        before = await count();
        return before > 0 && before === earlier;
      });
      await web.startWeb();
      await web.untilLater("continues", async () => (await count()) > before);
      expect((await taskOf(sent))?.status).toBe("running");
      await controller.stop();
      expect((await taskOf(sent))?.status).toBe("ready");
    },
    LIMIT_MS,
  );

  test(
    "ends what runs in the background after a turn, but no MCP server",
    async () => {
      const piDir = await mkdtemp(join(tmpdir(), "atelier-pi-"));
      cleanups.push(() => rm(piDir, { recursive: true, force: true }));
      const { servers, pids } = await mcpStarts(piDir);
      await Bun.write(
        join(piDir, "mcp.json"),
        JSON.stringify({ mcpServers: servers }),
      );
      const ready = pids
        .map((name) => `[ -s "${join(piDir, name).replaceAll("\\", "/")}" ]`)
        .join(" && ");
      const service = modelService(({ messages, taskIds }) =>
        messages.at(-1)?.role === "user"
          ? bash(
              `until ${ready}; do sleep 0.1; done; sh -c '${OWN_PID} > background.pid; sleep 300; :' >/dev/null 2>&1 & until [ -s background.pid ]; do sleep 0.1; done`,
            )
          : finishCall(taskIds),
      );
      const { project, connect, comment, taskOf } = await setUpAgents();
      const sent = await comment("One", "goals", "hyperagentic.implementer");
      const { controller } = connect(
        LONG_CLAIMS,
        accessTo(service.address),
        await realInstances({ PI_CODING_AGENT_DIR: piDir }),
      );
      const ofServers = await Promise.all(pids.map((p) => pidIn(piDir, p)));
      const inBackground = await pidIn(project, "background.pid");
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      await until("the command ended", () => !isAlive(inBackground));
      // The servers would end in the same moment.
      await Bun.sleep(300);
      expect(ofServers.map(isAlive)).toEqual(pids.map(() => true));
      await controller.stop();
      await until("the servers ended", () => !ofServers.some(isAlive));
    },
    LIMIT_MS,
  );

  test(
    "says that it ended, also if its folder cannot be deleted",
    async () => {
      const own = await mkdtemp(join(tmpdir(), "atelier-own-tmp-"));
      const before = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP };
      Object.assign(process.env, { TMPDIR: own, TEMP: own });
      let said: string | undefined;
      const instance = (() => {
        try {
          return createStartInstance()({ cwd: own } as InstanceSetup, {
            hear: () => {},
            // It never gets what it asks for, so it waits.
            answer: () => new Promise(() => {}),
            onExit: (problem) => {
              said = problem;
            },
          });
        } finally {
          for (const [name, value] of Object.entries(before)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
          }
        }
      })();
      const [name = ""] = (await readdir(own)).filter((n) =>
        n.startsWith("atelier-instance-"),
      );
      const kept = join(own, name, "kept");
      await mkdir(kept);
      await Bun.write(join(kept, "file"), "text");
      // Windows deletes no file that a program has open, and others none in a folder like this.
      await chmod(kept, 0o555);
      const holder = Bun.spawn(
        [
          process.execPath,
          ...BUN_OPTIONS,
          join(import.meta.dir, "../support/open-file.ts"),
          "hold",
          join(kept, "file"),
          "60000",
        ],
        { stdin: "ignore", stdout: "pipe", stderr: "ignore" },
      );
      cleanups.push(async () => {
        holder.kill();
        await holder.exited;
        await chmod(kept, 0o755);
        await rm(own, { recursive: true, force: true });
      });
      if (process.platform === "win32") {
        await holder.stdout.getReader().read();
      }
      await instance.quit();
      expect(said).toContain("Its folder could not be deleted.");
    },
    LIMIT_MS,
  );
});

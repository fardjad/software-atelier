/** Controllers with real instances of Pi, and a service that plays the model. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  modelService,
  realInstances,
  SLOWER,
  setUpAgents,
} from "../support/agent-harness.ts";
import { finishCall } from "../support/model-service.ts";
import { LIMIT_MS } from "../support/patience.ts";
import { signInTo } from "../support/signed-in.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

const bash = (command: string) => ({ tool: "bash", input: { command } });

const git = async (cwd: string, ...args: string[]) => {
  const child = Bun.spawn(["git", ...args], { cwd, stdout: "ignore" });
  expect(await child.exited).toBe(0);
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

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
        SLOWER,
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
      const detached =
        'Bun.spawn(["sh", "-c", "echo $$ > background.pid; sleep 60"], { detached: true }).unref()';
      const service = modelService(({ messages, taskIds }) =>
        messages.at(-1)?.role === "user"
          ? bash(
              `"${process.execPath}" -e '${detached}' & echo $$ > shell.pid; sleep 60`,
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
      connect(SLOWER, accessTo(service.address), await realInstances());
      const pids = [
        await pidIn(project, "background.pid"),
        await pidIn(project, "shell.pid"),
      ];
      expect(pids.every(alive)).toBe(true);
      tab.act({ type: "interrupt", instanceId: "implementer-1" });
      await until("stopped", async () => (await taskOf(sent))?.finishedAt);
      expect(pids.some(alive)).toBe(false);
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
              "echo half > half.txt; echo $PPID > instance.pid; echo $$ > shell.pid; sleep 60",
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
      expect(pids.every(alive)).toBe(true);
      controller.kill("SIGKILL");
      await until("gone", () => !pids.some(alive));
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
              "echo $$ > shell.pid; for i in $(seq 1 400); do echo $i > count.txt; sleep 0.02; done",
            )
          : finishCall(taskIds),
      );
      const web = await setUpAgents();
      const { project, comment, connect, taskOf } = web;
      const sent = await comment("Count", "goals", "hyperagentic.implementer");
      const { controller } = connect(
        SLOWER,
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
      await web.moveOn(2500);
      // Long enough for the signal and for a few of its steps.
      await Bun.sleep(100);
      const before = await count();
      await Bun.sleep(60);
      expect(await count()).toBe(before);
      await web.startWeb();
      await web.untilLater("continues", async () => (await count()) > before);
      expect((await taskOf(sent))?.status).toBe("running");
      await controller.stop();
      expect((await taskOf(sent))?.status).toBe("ready");
    },
    LIMIT_MS,
  );
});

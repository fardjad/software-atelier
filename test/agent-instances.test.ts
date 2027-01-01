/** Controllers with real instances of Pi, and a service that plays the model. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { findEnvKeys } from "../node_modules/@earendil-works/pi-ai/dist/env-api-keys.js";
import { isModelVariable } from "../src/infrastructure/shared/model-variables.ts";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  modelService,
  piInstances,
  realInstances,
  SLOWER,
  setUpAgents,
  until,
} from "./support/agent-harness.ts";
import { finishCall } from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";
import { signInTo } from "./support/signed-in.ts";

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
    "an editor resolves three comments, and leaves one open with a reason",
    async () => {
      const service = modelService(({ messages, last, request, taskIds }) => {
        const role = messages.at(-1)?.role;
        const [task = ""] = taskIds;
        if (role === "user" && request.includes("price")) {
          return finishCall([task], "skipped", "Nobody decided on a price");
        }
        if (role === "user") {
          return { tool: "atelier_read", input: { ids: ["page:goals"] } };
        }
        const revision = /^revision: (\S+)$/m.exec(last)?.[1];
        const body = /^body:\n([\s\S]*)/m.exec(last)?.[1];
        if (revision && body) {
          return {
            tool: "atelier_apply_change_set",
            input: {
              pages: [
                {
                  slug: "goals",
                  revision,
                  body: `${body}\n\nDone: ${task}`,
                },
              ],
            },
          };
        }
        return finishCall([task], "done", "Added a line");
      });
      const { user, comment, connect, taskOf, watch } = await setUpAgents();
      await user.savePage.upsertPage({
        slug: "goals",
        phase: "discover",
        title: "Goals",
        body: "We want this.",
      } as never);
      const sent: Awaited<ReturnType<typeof comment>>[] = [];
      for (const text of ["One", "Two", "Which price?", "Three"]) {
        sent.push(await comment(text));
      }
      const tab = await watch();
      connect(SLOWER, accessTo(service.address), await piInstances());
      await until("all", async () =>
        (await Promise.all(sent.map(taskOf))).every((t) => t?.finishedAt),
      );
      const tasks = await Promise.all(sent.map(taskOf));
      expect(tasks.map((t) => t?.status)).toEqual([
        "done",
        "done",
        "closed",
        "done",
      ]);
      const page = await user.readContent.getPage("goals");
      for (const i of [0, 1, 3]) expect(page?.body).toContain(tasks[i]?.id);
      const comments = (await user.readSnapshot.getSnapshot()).comments;
      expect(
        comments.find((c) => c.id === sent[2]?.id)?.unfinished?.reason,
      ).toBe("Nobody decided on a price");
      expect(comments.filter((c) => c.status === "resolved")).toHaveLength(3);
      // Each task starts with an empty context, and says what it is about.
      const first = service.requests.filter(
        (r) => r.messages.at(-1)?.role === "user",
      );
      expect(first.every((r) => r.messages.length === 1)).toBe(true);
      expect(first[0]?.last).toContain('About: page "goals"');
      expect(first[0]?.system).toContain("You are a built-in agent of Atelier");
      await until("idle", () =>
        tab.state().instances.every((i) => i.status === "idle"),
      );
      expect(JSON.stringify(tab.state())).not.toContain("sk-test");
    },
    LIMIT_MS,
  );

  test(
    "summarizes a long context before the model is full",
    async () => {
      // Lines that an agent asks for stay as they are.
      const long = { tool: "read", input: { path: "long.txt", limit: 1 } };
      const isSummary = (r: { readonly last: string }) =>
        r.last.startsWith("# Conversation");
      let turn = 0;
      let task: readonly string[] = [];
      const service = modelService((request) => {
        if (isSummary(request)) return "They looked at long files.";
        if (turn === 0) task = request.taskIds;
        turn += 1;
        // The model could hold a million tokens.
        if (turn <= 4) {
          return { calls: [long], inputTokens: turn < 4 ? 380_000 : 410_000 };
        }
        return finishCall(task);
      });
      const { project, user, comment, connect, taskOf, watch } =
        await setUpAgents();
      await Bun.write(join(project, "long.txt"), "x".repeat(45_000));
      await user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({
          model: "large/model",
          costLimit: null,
        }),
      );
      const sent = await comment("Shorten the goals");
      const tab = await watch();
      connect(SLOWER, accessTo(service.address), await piInstances());
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      expect((await taskOf(sent))?.status).toBe("done");
      const summary = service.requests.findIndex(isSummary);
      expect(summary).toBe(4);
      expect(service.requests[summary + 1]?.messages[0]?.text).toContain(
        "They looked at long files.",
      );
      // The summary costs money too.
      await until(
        "costs",
        () => tab.state().usage.total.requests === service.requests.length,
      );
    },
    LIMIT_MS,
  );

  test(
    "reminds once about a missing result, and then the task fails",
    async () => {
      const service = modelService(() => "I looked at it.");
      const { comment, connect, taskOf } = await setUpAgents();
      const sent = await comment("Shorten the goals");
      connect(SLOWER, accessTo(service.address), await piInstances());
      await until("failed", async () => (await taskOf(sent))?.finishedAt);
      expect(await taskOf(sent)).toMatchObject({
        status: "failed",
        summary: "I looked at it.",
      });
      expect(service.requests).toHaveLength(2);
      expect(service.requests[1]?.last).toContain("without a result");
    },
    LIMIT_MS,
  );

  /** The service refuses, and the task has to say why. */
  const refuses = async (
    status: number,
    message: string,
    reason: string,
    requests: number,
  ) => {
    const service = modelService(() => ({ status, message }));
    const { comment, connect, taskOf } = await setUpAgents();
    const sent = await comment("Shorten the goals");
    connect(SLOWER, accessTo(service.address), await piInstances());
    await until("failed", async () => (await taskOf(sent))?.finishedAt);
    const task = await taskOf(sent);
    expect(task?.status).toBe("failed");
    expect(task?.summary).toContain(reason);
    expect(service.requests).toHaveLength(requests);
  };

  test(
    "tries again if the service is overloaded, and then fails",
    () => refuses(503, "Overloaded", "did not answer", 4),
    LIMIT_MS,
  );

  test(
    "says that the budget is used up",
    () => refuses(402, "Insufficient credits", "budget of the key", 1),
    LIMIT_MS,
  );

  test(
    "says that the service refused the model",
    () =>
      refuses(
        404,
        "No allowed providers are available for this model",
        "refused",
        1,
      ),
    LIMIT_MS,
  );

  test(
    "continues a task with a new key",
    async () => {
      const service = modelService(
        ({ messages, taskIds }) => {
          if (messages.at(-1)?.role === "user") {
            service.keys.clear();
            service.keys.add("new-key");
            return { tool: "atelier_outline", input: {} };
          }
          return finishCall(taskIds);
        },
        { keys: ["old-key"] },
      );
      const { comment, connect, taskOf, watch } = await setUpAgents();
      const tab = await watch();
      const sent = await comment("Shorten the goals");
      const { logged } = connect(
        SLOWER,
        accessTo(service.address, "old-key"),
        await piInstances(),
      );
      await until("waits", () =>
        tab.state().instances.some((i) => i.status === "waiting"),
      );
      expect((await taskOf(sent))?.status).toBe("running");
      tab.act({
        type: "save-model-access",
        address: service.address,
        source: "key",
        key: "new-key",
      });
      // It asks again with everything that it did before, and this time the model finishes.
      service.keys.add("new-key");
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      const everything = JSON.stringify([tab.state(), logged]);
      expect(everything).not.toContain("old-key");
      expect(everything).not.toContain("new-key");
    },
    LIMIT_MS,
  );

  test(
    "shows its console, and keeps a record that survives a restart",
    async () => {
      let go = () => {};
      const mayFinish = new Promise<void>((resolve) => {
        go = resolve;
      });
      const service = modelService(async ({ messages, taskIds }) => {
        if (messages.at(-1)?.role === "user") {
          return {
            text: "First I look around.",
            calls: [bash("echo hello from the shell")],
          };
        }
        await mayFinish;
        return finishCall(taskIds, "done", "Looked around");
      });
      const web = await setUpAgents();
      const { comment, connect, taskOf, stopWeb, startWeb } = web;
      const sent = await comment("Shorten the goals");
      const { controller } = connect(
        SLOWER,
        accessTo(service.address),
        await realInstances(),
      );
      await until("the second request", () => service.requests.length === 2);
      const live = await web.openConsole("editor-1");
      await until("drawn", () => live.drawn().includes("from the shell"));
      await stopWeb();
      go();
      await startWeb();
      await web.untilLater(
        "done",
        async () => (await taskOf(sent))?.finishedAt,
      );
      const tab = await web.watch();
      await until("listed", () => tab.state().groups[0]?.status === "done");
      const group = tab.state().groups[0];
      const record = () => web.get(`agents/record/${group?.id}`);
      const { entries } = await until("the record", async () => {
        const found = await record();
        return found.entries?.length >= 4 ? found : null;
      });
      expect(entries).toMatchObject([
        { kind: "task", title: "Shorten the goals" },
        { kind: "text", text: "First I look around." },
        {
          kind: "tool",
          name: "bash",
          input: "echo hello from the shell",
          output: expect.stringContaining("hello from the shell"),
        },
        { kind: "result", status: "done", text: "Looked around" },
      ]);

      await controller.stop();
      await stopWeb();
      await startWeb();
      const later = await web.watch();
      await until("still listed", () => later.state().groups.length === 1);
      expect(later.state().groups[0]).toMatchObject({
        id: group?.id,
        status: "done",
      });
      expect(await record()).toEqual({ entries });
    },
    LIMIT_MS,
  );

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

  test("knows the variables that Pi takes keys from", () => {
    const names = new Set<string>();
    const env = new Proxy({} as Record<string, string>, {
      get: (_, name) => {
        names.add(String(name));
        return "x";
      },
      has: () => true,
    });
    for (const { id } of builtinProviders()) findEnvKeys(id, env);
    expect(names.size).toBeGreaterThan(30);
    // Commands need these for other things, and Pi cannot use them without its providers.
    const shared =
      /^(AWS|GOOGLE_APPLICATION|GCLOUD|GOOGLE_CLOUD_(PROJECT|LOC))/;
    expect(
      [...names].filter((n) => !isModelVariable(n) && !shared.test(n)),
    ).toEqual([]);
  });

  test(
    "ends its commands when you stop a task, and tells the next one what is left",
    async () => {
      const service = modelService(({ last, messages, taskIds }) => {
        if (messages.at(-1)?.role !== "user") return finishCall(taskIds);
        return last.includes("Break it")
          ? bash(
              "echo half > half.txt; (while :; do date > background.log; sleep 0.05; done) >/dev/null 2>&1 & echo $! > background.pid; echo $$ > shell.pid; sleep 60",
            )
          : finishCall(taskIds);
      });
      const { project, user, connect, comment, taskOf, watch } =
        await setUpAgents({ onDisk: true });
      await git(project, "init", "-q");
      const tab = await watch();
      const first = await comment(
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
      const second = await comment(
        "Repair it",
        "other",
        "hyperagentic.implementer",
      );
      tab.act({ type: "interrupt", instanceId: "implementer-1" });
      await until("second", async () => (await taskOf(second))?.finishedAt);
      expect(pids.some(alive)).toBe(false);
      const stopped = await taskOf(first);
      expect(stopped).toMatchObject({ status: "closed", skipped: true });
      expect(stopped?.summary).toContain("You stopped this");
      expect(stopped?.leftFiles).toContain("half.txt");
      const told = service.requests.find((r) => r.last.includes("Repair it"));
      expect(told?.last).toContain("- half.txt");

      // A second attempt hears about it as well, and a later task does not.
      await user.sendSignal.sendAgain(first.signal.id);
      await until(
        "again",
        () =>
          service.requests.filter((r) => r.last.includes("Break it")).length >
          1,
      );
      expect(
        service.requests.findLast((r) => r.last.includes("Break it"))?.last,
      ).toContain("- half.txt");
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
          join(import.meta.dir, "support/controller-process.ts"),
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

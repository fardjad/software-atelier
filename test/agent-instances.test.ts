/** Controllers with real instances of Pi, and a service that plays the model. */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { findEnvKeys } from "../node_modules/@earendil-works/pi-ai/dist/env-api-keys.js";
import { isModelVariable } from "../src/infrastructure/shared/model-variables.ts";
import {
  accessTo,
  cleanUpAgents,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./support/agent-harness.ts";
import { testDisk } from "./support/memory-disk.ts";
import { finishCall } from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";
import { playedChanges } from "./support/played-changes.ts";
import { playedShell } from "./support/played-shell.ts";
import { until } from "./support/turns.ts";

afterEach(cleanUpAgents);

const bash = (command: string) => ({ tool: "bash", input: { command } });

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
      await testDisk.write(join(project, "long.txt"), "x".repeat(45_000));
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
      const shell = playedShell(() => ({ prints: "hello from the shell\n" }));
      const { controller } = connect(
        SLOWER,
        accessTo(service.address),
        await piInstances({ shell }),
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

  test("tells the next one what a stopped task left, and the same task as well", async () => {
    const changes = playedChanges();
    const { user, connect, comment, taskOf, watch } = await setUpAgents({
      changes,
    });
    const tab = await watch();
    const first = await comment(
      "Break it",
      "goals",
      "hyperagentic.implementer",
    );
    const { instance } = connect();
    const implementer = await instance();
    const gets = (text: string) =>
      until(text, () => {
        const prompt = implementer.prompt();
        return prompt?.includes(text) ? prompt : null;
      });
    await gets("Break it");
    await implementer.call("place", {});
    changes.write("half.txt", "half");
    tab.act({ type: "interrupt", instanceId: "implementer-1" });
    await until("stopped", async () => (await taskOf(first))?.finishedAt);
    const stopped = await taskOf(first);
    expect(stopped?.summary).toContain("You stopped this");
    expect(stopped?.leftFiles).toEqual(["half.txt"]);

    await comment("Repair it", "other", "hyperagentic.implementer");
    expect(await gets("Repair it")).toContain("- half.txt");
    await implementer.finish("done", "Repaired");
    implementer.settle();
    // A second attempt hears about it as well, and a later task does not.
    await user.sendSignal.sendAgain(first.signal.id);
    expect(await gets("Break it")).toContain("- half.txt");
    await implementer.finish("done", "Did it");
    implementer.settle();
    await comment("Something else", "other", "hyperagentic.implementer");
    expect(await gets("Something else")).not.toContain("- half.txt");
  });
});

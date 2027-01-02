import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { linkToApp } from "../src/infrastructure/controller/app-link.ts";
import { createUsageLog } from "../src/infrastructure/web-server/usage-log.ts";
import type { OperationResult } from "../src/model/index.ts";
import {
  cleanUpAgents,
  setUpAgents as setUp,
} from "./support/agent-harness.ts";
import { testDisk } from "./support/memory-disk.ts";
import { startHere } from "./support/program.ts";
import { signInTo } from "./support/signed-in.ts";
import { aMoment, until } from "./support/turns.ts";

afterEach(cleanUpAgents);

describe("controller", () => {
  test("says which agents run only once while the server is slow to save it", async () => {
    const { connect, comment, moveOn } = await setUp();
    const slow = Promise.withResolvers<void>();
    const web = connect({ tickMs: 1000 });
    await until("first", () => web.calls.includes("claim"));
    web.holdActive(slow.promise);
    web.calls.length = 0;
    await moveOn(5000);
    expect(web.calls.filter((name) => name === "active")).toHaveLength(1);
    slow.resolve();
    await comment("Shorten the goals");
    const editor = await web.instance();
    await until("task", () => editor.taskIds().length === 1);
  });

  test("gives a comment to its agent, and saves the result", async () => {
    const { connect, comment, taskOf, watch } = await setUp();
    const tab = await watch();
    expect(tab.state().connected).toBe(false);
    const sent = await comment("Shorten the goals");
    const editor = await connect().instance();
    expect(editor.setup.role.id).toBe("hyperagentic.editor");
    await until("task", () => editor.taskIds().length === 1);
    expect(editor.prompt()).toContain("Shorten the goals");
    await until("running", () =>
      tab.state().instances.some((i) => i.status === "working"),
    );
    expect(tab.state().groups.map((g) => g.title)).toEqual([
      "Shorten the goals",
    ]);
    await editor.finish("done", "Shortened");
    editor.settle();
    expect(await taskOf(sent)).toMatchObject({
      status: "done",
      summary: "Shortened",
      agent: "hyperagentic.editor",
      instance: "editor-1",
    });
    await until("done", () => tab.state().groups[0]?.status === "done");
    // The instance takes the next task.
    await comment("And the title");
    await until("next", () => editor.prompt()?.includes("And the title"));
  });

  test("keeps new settings if older ones took longer to read", async () => {
    const { user, watch, webRoles } = await setUp();
    const tab = await watch();
    const limit = () => tab.state().settings["hyperagentic.editor"]?.costLimit;
    const readSettings = webRoles.listRoleSettings.bind(webRoles);
    let slow = 0;
    const slowRead = Promise.withResolvers<void>();
    const spy = spyOn(webRoles, "listRoleSettings").mockImplementation(
      async () => {
        const found = await readSettings();
        slow += 1;
        if (slow === 1) {
          await slowRead.promise;
        }
        return found;
      },
    );
    try {
      await user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({
          costLimit: 7,
        }),
      );
      await until("the slow read", () => slow > 0);
      await user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({
          costLimit: 8,
        }),
      );
      slowRead.resolve();
      await until("the new limit", () => limit() === 8);
      await aMoment();
      expect(limit()).toBe(8);
    } finally {
      spy.mockRestore();
    }
  });

  test("refuses a second controller, also while the server is away", async () => {
    const web = await setUp();
    const { dir, user, connect, stopWeb, startWeb, initiativeId, url } = web;
    const first = connect({ activeMs: 5000 });
    const owner = async () =>
      (await user.manageInstances.getActiveAgents())[initiativeId]
        ?.controllerId;
    await until("known", owner);
    const second = connect();
    expect(await until("refused", second.refused)).toContain("already runs");
    await stopWeb();
    await startWeb();
    // Whoever is first after a restart must not take over.
    const third = connect();
    await web.untilLater("back", () => first.app.connected());
    await web.untilLater("refused", third.refused);
    expect(third.refused()).toContain("already runs");
    expect(third.app.connected()).toBe(false);

    await first.controller.stop();
    first.app.close();
    await until("released", async () => !(await owner()));
    const fourth = connect();
    await until("connected", () => fourth.app.connected());

    const nowhere = linkToApp({
      find: async () => ({
        url: url(),
        key: (await signInTo(dir)).controller.token,
      }),
      initiativeId: `${initiativeId}x`,
      controllerId: "c",
      hear: () => {},
      onConnection: () => {},
      onRefused: (reason) => {
        missing = reason;
      },
    });
    let missing: string | undefined;
    expect(await until("unknown", () => missing)).toContain("no initiative");
    nowhere.close();
  });

  test("starts by itself after one that was cut off", async () => {
    const { connect, stopWeb, startWeb, untilLater, user, initiativeId } =
      await setUp();
    const first = connect({ activeMs: 5000 });
    await until(
      "known",
      async () =>
        (await user.manageInstances.getActiveAgents())[initiativeId]
          ?.controllerId,
    );
    // Nobody said goodbye, as when the machine restarts.
    await stopWeb();
    first.app.close();
    await startWeb();
    const second = connect();
    await until("told to wait", () => second.keptOut() > 0);
    expect(second.app.connected()).toBe(false);
    await untilLater("connected", () => second.app.connected());
    expect(second.refused()).toBeUndefined();
  });

  test("keeps working while the server restarts", async () => {
    const { connect, comment, taskOf, stopWeb, startWeb, untilLater } =
      await setUp();
    const sent = await comment("Shorten the goals");
    const { instance, app } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    await stopWeb();
    // The result arrives although nobody can take it yet.
    const finished = editor.finish("done", "Shortened");
    await startWeb();
    await untilLater("back", () => app.connected());
    await untilLater(
      "saved",
      async () => (await taskOf(sent))?.status === "done",
    );
    await finished;
  });

  test("pauses before the claim ends, and stops if another agent has the task", async () => {
    const { user, connect, comment, taskOf, ...web } = await setUp();
    const sent = await comment("Shorten the goals");
    const { instance, instances } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    const claimEnds = async () =>
      Date.parse((await taskOf(sent))?.claimExpiresAt ?? "");
    // Together this is longer than a claim lasts without renewals.
    for (let i = 0; i < 3; i++) {
      const before = await claimEnds();
      await web.moveOn(400);
      await until("renewed", async () => (await claimEnds()) > before);
    }
    expect(editor.frozen).toBe(false);

    await web.stopWeb();
    await web.untilLater("paused", () => editor.frozen);
    expect(await claimEnds()).toBeGreaterThan(Date.now());
    // The claim and the sign of life end, and the external agent takes the task.
    const mine = await web.untilLater("yours", () =>
      user.claimTasks.claimNext(),
    );
    await web.startWeb();
    await web.untilLater("interrupted", () => editor.has("interrupt"));
    await until("running again", () => !editor.frozen);
    expect(await taskOf(sent)).toMatchObject({
      status: "running",
      claimId: mine.claimId,
    });
    expect(instances).toHaveLength(1);
  });

  test("gives its tasks back when it stops, and after a crash only the unfinished ones", async () => {
    const { user, connect, comment, taskOf, initiativeId, untilLater } =
      await setUp();
    const sent = await comment("Shorten the goals");
    const first = connect();
    const editor = await first.instance();
    await until("task", () => editor.taskIds().length === 1);
    expect(await user.claimTasks.claimNext()).toBeNull();
    await first.controller.stop();
    expect(editor.stopped).toBe(true);
    expect((await taskOf(sent))?.status).toBe("ready");
    first.app.close();
    // A sign of life that was still being saved must not outlive the goodbye.
    await until(
      "released",
      async () => !(await user.manageInstances.getActiveAgents())[initiativeId],
    );

    const second = connect();
    const again = await second.instance();
    await until("task", () => again.taskIds().length === 1);
    second.crash();
    const mine = await untilLater("after the claim", () =>
      user.claimTasks.claimNext(),
    );
    expect(mine.tasks.map((i) => i.message)).toEqual(["Shorten the goals"]);
  });

  test("stops a task that you stop or withdraw", async () => {
    const { user, connect, comment, taskOf, watch, untilLater } = await setUp();
    const tab = await watch();
    const stopped = await comment("Shorten the goals");
    const { instance, instances } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    await until("shown", () => tab.state().instances.length === 1);
    tab.act({ type: "interrupt", instanceId: "editor-1" });
    const closed = await until("closed", async () => {
      const task = await taskOf(stopped);
      return task?.status === "closed" ? task : null;
    });
    expect(closed.summary).toContain("You stopped this");
    // No other instance picks it up, but you can send it again.
    await aMoment();
    expect(instances).toHaveLength(1);
    await user.sendSignal.sendCommentAgain(stopped.id);
    await until("again", () => editor.told.filter((t) => t.name === "task")[1]);

    // The place is free only after the process is gone, because it does not listen.
    editor.obedient = false;
    await user.comments.deleteComment(stopped.id);
    await until("interrupted", () => editor.told.at(-1)?.name === "interrupt");
    await comment("Another one about the goals");
    await aMoment();
    expect(editor.stopped).toBe(false);
    expect(instances).toHaveLength(1);
    const next = await untilLater("the next instance", () => instances[1]);
    expect(editor.stopped).toBe(true);
    await until("next", () => next.prompt()?.includes("Another one"));
  });

  test("reminds an agent once, and then the task fails", async () => {
    const { connect, comment, taskOf } = await setUp();
    const sent = await comment("Shorten the goals");
    const { instance } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    editor.settle("I think it is fine.");
    await until("reminded", () => editor.has("remind"));
    expect((await taskOf(sent))?.status).toBe("running");
    editor.settle("I think it is fine as it is.");
    const failed = await until("failed", async () => {
      const task = await taskOf(sent);
      return task?.status === "failed" ? task : null;
    });
    expect(failed.summary).toBe("I think it is fine as it is.");

    const second = await comment("Another one");
    await until("task", () => editor.prompt()?.includes("Another one"));
    editor.events.onExit("It broke");
    await until("ended", async () =>
      (await taskOf(second))?.summary?.includes("ended unexpectedly"),
    );
  });

  test("an agent never speaks for you", async () => {
    const { user, connect, comment } = await setUp();
    const sent = await comment("Use the new parser");
    const { instance } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    const save = async (collection: string, id: string, data: object) => {
      const { conflicts } = (await editor.call("operation", {
        name: "apply-change-set",
        input: { records: [{ collection, id, data }] },
      })) as OperationResult;
      if (conflicts[0]) throw new Error(conflicts[0].reason);
    };
    const decision = {
      title: "Parser",
      verdict: "Use the new one",
      status: "accepted",
      rationale: "It is faster",
    };
    await expect(
      save("decisions", "d1", { ...decision, approval: { kind: "button" } }),
    ).rejects.toThrow("button in the browser");
    await expect(
      save("decisions", "d1", {
        ...decision,
        approval: { kind: "quote", quote: "Yes" },
      }),
    ).rejects.toThrow("not enough");
    const question = {
      title: "Which parser?",
      context: "There are two.",
      options: [
        { id: "new", label: "The new one" },
        { id: "old", label: "The old one" },
      ],
    };
    await expect(
      save("questions", "q1", {
        ...question,
        status: "answered",
        answer: {
          selectedOptionIds: ["new"],
          freeText: "",
          answeredAt: new Date().toISOString(),
        },
      }),
    ).rejects.toThrow("Only the user can answer");
    await save("questions", "q1", question);
    // Your comment is an approval, because you wrote it.
    await save("decisions", "d1", {
      ...decision,
      approval: { kind: "comment", id: sent.id },
    });
    expect(
      (await user.readContent.getRecord("decisions", "d1"))?.data.status,
    ).toBe("accepted");
  });

  test.each([
    ["deleted in the browser", true],
    ["gone with a change of the branch", false],
  ])(
    "stops if its initiative is %s, and a new one starts without costs",
    async (_, inBrowser) => {
      const {
        user,
        dir,
        url,
        fetch,
        watch,
        initiativeId,
        localName,
        timers,
        moveOn,
      } = await setUp();
      await createUsageLog(dir, testDisk).add(localName, {
        at: new Date().toISOString(),
        roleId: "hyperagentic.editor",
        instanceId: "editor-1",
        model: "a/model",
        input: 1,
        cached: 0,
        cacheWrite: 0,
        output: 1,
        cost: 2,
      });
      const tab = await watch();
      const first = startHere(
        [
          ...["controller", "--initiative", initiativeId],
          ...["--port", new URL(url()).port],
        ],
        { timers },
      );
      await until("connected", () => tab.state().connected);
      await until("costs", () => tab.state().usage.total.cost === 2);
      if (inBrowser) {
        await fetch(`${url()}/api/initiatives/${initiativeId}`, {
          method: "DELETE",
        });
      } else {
        await testDisk.rename(
          join(dir, "initiatives"),
          join(dir, "..", "other-branch"),
        );
      }
      // Without the connection, it learns this only when it connects again.
      await until("the reason", async () => {
        await moveOn(1000);
        return first.err();
      });
      expect(await first.ended).toBe(1);
      expect(first.out() + first.err()).toMatch(
        /is not here any more|There is no initiative/,
      );

      const next = await user.manageInitiatives.createInitiative({
        title: "Test project",
      });
      expect(next.id).toBe(initiativeId);
      const again = await watch();
      expect(again.state().usage.total.cost).toBe(0);
      expect(await user.manageInstances.getActiveAgents()).toEqual({});
    },
  );

  test("the command belongs to its workspace, and finds its server again on another port", async () => {
    const { watch, dir, initiativeId, url, stopWeb, startWeb, timers, moveOn } =
      await setUp();
    const other = await setUp();
    const tab = await watch();
    const otherTab = await other.watch();
    const args = ["controller", "--initiative", initiativeId];
    const inWorkspace = [...args, "--workspace", dir];
    const first = startHere(inWorkspace, { timers });
    await until("connected", () => tab.state().connected);
    const second = startHere(inWorkspace, { timers });
    expect(await second.ended).toBe(1);
    expect(second.err()).toContain("already runs");

    const port = Number(new URL(url()).port);
    await stopWeb();
    const occupied = Bun.serve({
      hostname: "127.0.0.1",
      port,
      fetch: () => new Response(null, { status: 404 }),
    });
    try {
      await startWeb(0);
      const reopened = await watch();
      await until("reconnected on the new port", async () => {
        await moveOn(100);
        return reopened.state().connected;
      });
      expect(otherTab.state().connected).toBe(false);
    } finally {
      await occupied.stop(true);
    }
    // The same press can arrive twice, and must not end it before it cleaned up.
    first.press();
    first.press();
    expect(await first.ended).toBe(0);
    expect(first.out()).toContain("Stopping");
  });
});

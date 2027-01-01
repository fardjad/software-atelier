/** Typing to agents in their consoles, with real instances and a service that plays the model. */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { RoleSettings } from "../src/model/index.ts";
import {
  accessTo,
  aMoment,
  cleanUpAgents,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
  until,
} from "./support/agent-harness.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
} from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";

afterEach(cleanUpAgents);

const ENTER = "\r";
const ALT_ENTER = "\x1b\r";
const ESC = "\x1b";

/** An editor that has finished one comment, and its open console. */
async function openEditor(
  answer: (request: ModelRequest) => Answer | Promise<Answer>,
) {
  const service = modelService((request) => {
    const { messages, last, taskIds } = request;
    const isFirst = messages.at(-1)?.role === "user" && taskIds.length > 0;
    return isFirst && last.includes("Get ready")
      ? finishCall(taskIds, "done", "Ready")
      : answer(request);
  });
  const web = await setUpAgents();
  const { controller, crash } = web.connect(
    SLOWER,
    accessTo(service.address),
    await piInstances(),
  );
  const ready = await web.comment("Get ready");
  await until("ready", async () => (await web.taskOf(ready))?.finishedAt);
  await until("idle", () => controller.state().instances[0]?.status === "idle");
  const console = await web.openConsole("editor-1");
  await until("drawn", () => console.drawn().includes("a/model"));
  const type = async (text: string, key = ENTER) => {
    console.type(text);
    // Pi takes keys that arrive together for pasted text.
    await aMoment();
    console.type(key);
  };
  const message = (text: string) =>
    until(`the task for "${text}"`, async () => {
      const { signals } = await web.user.readSnapshot.getSnapshot();
      const found = signals.find((s) => s.tasks[0]?.message === text);
      return found?.tasks?.[0]?.finishedAt ? found.tasks[0] : null;
    });
  return { ...web, service, controller, crash, console, type, message };
}

describe("typing to an agent", () => {
  test(
    "a message to an idle instance continues its context, and the answer is the result",
    async () => {
      const { service, type, message, watch, controller, console } =
        await openEditor(({ last }) => `You said: ${last}`);
      await type("What did you do?");
      expect(await message("What did you do?")).toMatchObject({
        status: "done",
        agent: "hyperagentic.editor",
        summary: "You said: What did you do?",
      });
      await until("idle", () => !controller.state().instances[0]?.groupId);
      await type("And before that?");
      await message("And before that?");
      expect(service.requests).toHaveLength(3);
      const said = service.requests[2]?.messages.map((m) => m.text).join("\n");
      expect(said).toContain("Get ready");
      expect(said).toContain("You said: What did you do?");
      const tab = await watch();
      expect(tab.state().groups.map((g) => g.title)).toEqual([
        "Get ready",
        "What did you do?",
        "And before that?",
      ]);

      await until("idle", () => !controller.state().instances[0]?.groupId);
      await type("/clear");
      await aMoment();
      await type("Who are you?");
      await message("Who are you?");
      expect(service.requests[3]?.messages).toHaveLength(1);
      expect(console.drawn()).not.toContain("not available");
    },
    LIMIT_MS,
  );

  test(
    "a message redirects a working instance, and one for afterwards waits",
    async () => {
      let go = () => {};
      const waiting = new Promise<void>((resolve) => {
        go = resolve;
      });
      const { service, comment, type, message, taskOf, get, watch } =
        await openEditor(async ({ messages, last, taskIds }) => {
          if (last.includes("Shorten")) {
            await waiting;
            return { tool: "atelier_outline", input: {} };
          }
          if (messages.at(-1)?.role === "user" && last.includes("only")) {
            return finishCall(taskIds, "done", "Only the first page");
          }
          return "The rest is fine.";
        });
      const sent = await comment("Shorten the goals");
      await until("the request", () => service.requests.length === 2);
      await type("Do only the first page");
      await type("Is the rest fine?", ALT_ENTER);
      go();
      const after = await message("Is the rest fine?");
      expect(await taskOf(sent)).toMatchObject({
        status: "done",
        summary: "Only the first page",
      });
      expect(after.summary).toBe("The rest is fine.");
      // The first message belongs to the task, so it is not one of its own.
      const tab = await watch();
      const group = await until("one group for both", () =>
        tab
          .state()
          .groups.find((g) => g.tasks.length === 2 && g.status === "done"),
      );
      expect(group.tasks.map((t) => t.label)).toEqual([
        "Shorten the goals",
        "Is the rest fine?",
      ]);
      const { entries } = await get(`agents/record/${group.id}`);
      expect(
        entries.filter((e: { kind: string }) => e.kind === "user"),
      ).toEqual([
        { kind: "user", text: "Do only the first page" },
        { kind: "user", text: "Is the rest fine?" },
      ]);
    },
    LIMIT_MS,
  );

  test(
    "a decision links to the message that approved it",
    async () => {
      const decide = (verdict: string) => ({
        tool: "atelier_apply_change_set",
        input: {
          records: [
            {
              collection: "decisions",
              id: "d1",
              data: {
                title: "Storage",
                verdict,
                rationale: "It is simple.",
                status: "accepted",
                affectsNoPage: true,
                approval: { kind: "message" },
              },
            },
          ],
        },
      });
      const { service, comment, type, message, taskOf, user } =
        await openEditor(({ messages, last, taskIds }) => {
          if (messages.at(-1)?.role !== "user") {
            return taskIds.length > 0 && !last.includes("saved")
              ? finishCall(taskIds, "skipped", last.slice(0, 200))
              : "Saved.";
          }
          return decide("Use files");
        });
      // Nobody typed anything about this, whatever the agent says.
      const sent = await comment("Decide about the storage");
      await until("refused", async () => (await taskOf(sent))?.finishedAt);
      expect((await taskOf(sent))?.summary).toContain("did not type");
      expect(await user.readContent.getRecord("decisions", "d1")).toBeNull();

      await type("Yes, use files");
      await message("Yes, use files");
      expect(service.requests.at(-1)?.last).not.toContain("rror");
      const decision = await user.readContent.getRecord("decisions", "d1");
      expect(decision?.data).toMatchObject({
        status: "accepted",
        approval: {
          kind: "message",
          id: expect.stringMatching(/^run-\w+\.1$/),
          quote: "Yes, use files",
        },
      });
    },
    LIMIT_MS,
  );

  test(
    "a message that changes files waits for the task that has them",
    async () => {
      const { project, user, initiativeId, type, message, controller } =
        await openEditor(({ messages }) =>
          messages.at(-1)?.role === "user"
            ? {
                tool: "write",
                input: { path: "notes.txt", content: "from the editor" },
              }
            : "Wrote it.",
        );
      const other = await user.contentChanges.inInitiative(initiativeId, () =>
        user.claimTasks.startMessage("Rebuild everything", 60_000, {
          agent: "hyperagentic.implementer",
          instance: "implementer-1",
        }),
      );
      expect(
        await user.holdProjectFiles.takeProjectFiles(other.claimId),
      ).toEqual({});
      await type("Write it down");
      await until("it says why it waits", () =>
        controller
          .state()
          .instances[0]?.action?.includes('in use by "Rebuild everything"'),
      );
      const file = Bun.file(join(project, "notes.txt"));
      expect(await file.exists()).toBe(false);
      await user.finishTasks.finish({
        claimId: other.claimId,
        taskIds: other.tasks.map((t) => t.id),
        result: "done",
        summary: "Rebuilt",
      });
      await message("Write it down");
      expect(await file.text()).toBe("from the editor");
    },
    LIMIT_MS,
  );

  test(
    "Esc stops the answer, and unsent text stays when a task arrives",
    async () => {
      const {
        comment,
        type,
        message,
        taskOf,
        console,
        controller,
        openConsole,
      } = await openEditor(async ({ last, taskIds }) => {
        if (last.includes("slow")) await Bun.sleep(3_000);
        return taskIds.length > 0 ? finishCall(taskIds) : "Done.";
      });
      await type("Do something slow");
      await until("working", () => controller.state().instances[0]?.groupId);
      await aMoment();
      console.type(ESC);
      expect(await message("Do something slow")).toMatchObject({
        status: "closed",
        skipped: true,
      });
      await until("idle", () => !controller.state().instances[0]?.groupId);

      console.type("half a thought");
      await aMoment();
      const sent = await comment("Shorten the goals");
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      const reloaded = await openConsole("editor-1");
      await until("still there", () =>
        reloaded.drawn().includes("half a thought"),
      );
    },
    LIMIT_MS,
  );

  test(
    "a message ends with its instance",
    async () => {
      const { service, type, controller, user } = await openEditor(
        async ({ last }) => {
          if (last.includes("wait")) await Bun.sleep(3_000);
          return "Tidy.";
        },
      );
      await type("Please wait");
      await until("asked", () => service.requests.length === 2);
      await controller.stop();
      const { signals } = await user.readSnapshot.getSnapshot();
      const signal = signals.find((s) => s.tasks[0]?.message === "Please wait");
      // Your own listener must not get what was meant for this instance.
      expect(await user.claimTasks.claimNext()).toBeNull();
      const now = (await user.readSnapshot.getSnapshot()).signals.find(
        (s) => s.id === signal?.id,
      );
      expect(now?.tasks?.[0]?.status).toBe("closed");
    },
    LIMIT_MS,
  );

  /** An agent that asks for a price, and then writes it into a page that waits for it. */
  const asking = async () => {
    const editor = await openEditor(({ messages, last, request, taskIds }) => {
      const isNew = messages.at(-1)?.role === "user";
      if (last === "Thanks") return "You are welcome.";
      if (
        isNew &&
        request.includes("price") &&
        !request.includes("waited for")
      ) {
        return {
          tool: "atelier_ask",
          input: {
            taskIds,
            request: {
              title: "Price",
              text: "What does it cost?",
              options: [
                { label: "Nothing", recommended: true },
                { label: "Ten euros", description: "For each month" },
              ],
            },
            pages: ["goals"],
          },
        };
      }
      return finishCall(taskIds, "done", last);
    });
    await editor.user.savePage.upsertPage({
      slug: "goals",
      phase: "discover",
      title: "Goals",
      summary: "",
      body: "A goal.",
    });
    const sent = await editor.comment("Add the price", "costs");
    const waiting = await until("waiting", async () => {
      const task = await editor.taskOf(sent);
      return task?.status === "waiting" ? task : null;
    });
    const id = waiting.waitsFor?.id ?? "";
    const answerOnPage = () =>
      editor.fetch(
        `${editor.url()}/api/initiatives/${editor.initiativeId}/playbooks/hyperagentic/questions/${id}/answer`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ selectedOptionIds: ["option-2"] }),
        },
      );
    const signals = async () =>
      (await editor.user.readSnapshot.getSnapshot()).signals;
    return { ...editor, sent, waiting, id, answerOnPage, signals };
  };

  test(
    "a question can be answered in the console, and the task continues once",
    async () => {
      const {
        waiting,
        id,
        console,
        taskOf,
        sent,
        user,
        signals,
        service,
        controller,
        comment,
      } = await asking();
      expect(waiting.waitingPages).toEqual(["goals"]);
      await until("the question", () => console.drawn().includes("Ten euros"));
      expect(controller.state().instances[0]).toMatchObject({
        status: "waiting",
        action: "Waits for your answer: Price",
      });
      // Its page stays taken, and the next task says why it waits.
      const next = await comment("Shorten the costs", "costs");
      await until("the reason", async () =>
        Object.values(
          (await user.readSnapshot.getSnapshot()).taskHoldups ?? {},
        ).some((r) => r.includes("which waits for your answer")),
      );
      console.type("\x1b[B");
      await aMoment();
      console.type(ENTER);
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      const task = await taskOf(sent);
      expect(task?.summary).toContain("Ten euros");
      expect(task?.waitingPages).toBeUndefined();
      const question = await user.readContent.getRecord("questions", id);
      expect(question?.data).toMatchObject({
        status: "answered",
        answer: { selectedOptionIds: ["option-2"], answeredIn: "browser" },
      });
      await until("next", async () => (await taskOf(next))?.finishedAt);
      expect(
        (await signals()).some((s) => s.tasks[0]?.action === "answer-question"),
      ).toBe(false);
      expect(
        service.requests.filter((r) => r.request.includes("Ten euros")),
      ).toHaveLength(1);
    },
    LIMIT_MS,
  );

  test(
    "two questions are asked one after the other, and the task gets both answers",
    async () => {
      const editor = await openEditor(({ messages, last, taskIds }) =>
        messages.at(-1)?.role === "user"
          ? {
              tool: "atelier_ask",
              input: {
                taskIds,
                request: { title: "Price", text: "What does it cost?" },
                more: [
                  {
                    title: "Color",
                    text: "Which color?",
                    options: [{ label: "Red" }, { label: "Dark blue" }],
                  },
                ],
              },
            }
          : finishCall(taskIds, "done", last),
      );
      const sent = await editor.comment("Add the price", "costs");
      const { console } = editor;
      await until("price", () => console.drawn().includes("does it cost"));
      console.type("Ten euros");
      await aMoment();
      console.type(ENTER);
      await until("color", () => console.drawn().includes("Dark blue"));
      expect((await editor.taskOf(sent))?.status).toBe("waiting");
      console.type("\x1b[B");
      await aMoment();
      console.type(ENTER);
      await until("done", async () => (await editor.taskOf(sent))?.finishedAt);
      const { summary } = (await editor.taskOf(sent)) ?? {};
      expect(summary).toContain("- Price: Ten euros");
      expect(summary).toContain("- Color: Dark blue");
    },
    LIMIT_MS,
  );

  test(
    "an answer on the page closes the question in the console",
    async () => {
      const { console, answerOnPage, taskOf, sent, signals, type, message } =
        await asking();
      await until("the question", () => console.drawn().includes("Ten euros"));
      expect((await answerOnPage()).status).toBe(200);
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      expect((await taskOf(sent))?.summary).toContain("Ten euros");
      expect(
        (await signals()).some((s) => s.tasks[0]?.action === "answer-question"),
      ).toBe(false);
      // The editor of Pi is back, so what is typed now is a message.
      await type("Thanks");
      expect((await message("Thanks")).status).toBe("done");
    },
    LIMIT_MS,
  );

  test(
    "without its instance, a task waits on and continues with the answer",
    async () => {
      const web = await asking();
      await web.controller.stop();
      web.crash();
      expect((await web.taskOf(web.sent))?.status).toBe("waiting");
      // As long as the web app knows the first controller, it refuses another one.
      await until(
        "gone",
        async () =>
          Object.keys(await web.user.manageInstances.getActiveAgents())
            .length === 0,
      );
      const second = web.connect(
        SLOWER,
        accessTo(web.service.address),
        await piInstances(),
      );
      const next = await web.comment("Shorten the costs", "costs");
      await until("place", async () => (await web.taskOf(next))?.finishedAt);
      await web.answerOnPage();
      await until("done", async () => (await web.taskOf(web.sent))?.finishedAt);
      expect((await web.taskOf(web.sent))?.status).toBe("done");
      expect(second.controller.state().instances).toHaveLength(1);
      const prompt = web.service.requests.at(-1)?.last ?? "";
      expect(prompt).toContain("The answer you waited for");
      expect(prompt).toContain("option-2");
    },
    LIMIT_MS,
  );

  test(
    "Esc on a question stops the task",
    async () => {
      const { console, taskOf, sent, user, id } = await asking();
      await until("the question", () => console.drawn().includes("Ten euros"));
      console.type(ESC);
      await until("closed", async () => (await taskOf(sent))?.finishedAt);
      expect(await taskOf(sent)).toMatchObject({
        status: "closed",
        skipped: true,
      });
      expect(
        (await user.readContent.getRecord("questions", id))?.data.status,
      ).toBe("open");
    },
    LIMIT_MS,
  );
});

describe("what agents cost", () => {
  /** Two calls of a tool, and then a result. */
  const working = ({ last, messages, taskIds }: ModelRequest): Answer => {
    const calls = messages.filter((m) => m.role === "tool").length;
    return last === "Hello" || calls >= 2
      ? finishCall(taskIds, "done", "Written")
      : { tool: "atelier_outline", input: {} };
  };
  /** Fresh, so that earlier results of tools do not count. */
  const start = async (
    settings: Partial<RoleSettings> = {},
    answer: (request: ModelRequest) => Answer | Promise<Answer> = working,
  ) => {
    const service = modelService(answer);
    const web = await setUpAgents();
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => settings,
    );
    const { controller } = web.connect(
      SLOWER,
      accessTo(service.address),
      await piInstances(),
    );
    const tab = await web.watch();
    return { ...web, service, controller, tab };
  };

  test(
    "every request counts, also a failed one, for the task, the agent, and the initiative",
    async () => {
      let failed = false;
      const web = await start({}, (request) => {
        if (failed) return working(request);
        failed = true;
        return { status: 500, message: "Broken" };
      });
      const sent = await web.comment("Shorten");
      await until("done", async () => (await web.taskOf(sent))?.finishedAt);
      const { requests } = web.service;
      expect(requests).toHaveLength(4);
      const usage = await until("usage", () => {
        const now = web.tab.state().usage;
        return now.total.requests === 4 ? now : null;
      });
      // Three answers, each with 200 new, 800 cached, and 100 written tokens.
      expect(usage.total).toMatchObject({
        unknown: 0,
        input: 3000,
        cached: 2400,
        output: 300,
      });
      expect(usage.total.cost).toBeGreaterThan(0);
      expect(usage.roles["hyperagentic.editor"]).toEqual(usage.total);
      expect(usage.today).toBeCloseTo(usage.total.cost);
      const group = await until("the task", () =>
        web.tab.state().groups.find((g) => g.status === "done"),
      );
      expect(group.cost).toBeCloseTo(usage.total.cost);
      expect(group.tokens).toEqual({ input: 3000, cached: 2400, output: 300 });

      await web.stopWeb();
      await web.startWeb();
      const later = await web.watch();
      expect(later.state().usage.total).toEqual(usage.total);
    },
    LIMIT_MS,
  );

  test(
    "at its limit, an agent stops and asks, and goes on with a higher one",
    async () => {
      const web = await start({ costLimit: 0.001 });
      const sent = await web.comment("Shorten");
      const atLimit = () =>
        until("the limit", () =>
          web.controller.state().instances.find((i) => i.atLimit !== undefined),
        );
      expect(await atLimit()).toMatchObject({
        status: "waiting",
        atLimit: 0.001,
      });
      const console = await web.openConsole("editor-1");
      await until("the question", () =>
        console.drawn().includes("May it cost more?"),
      );
      await aMoment();
      expect(web.service.requests).toHaveLength(1);
      expect((await web.taskOf(sent))?.finishedAt).toBeUndefined();

      // In the console, only as far as it was allowed.
      console.type(ENTER);
      await until("one more", () => web.service.requests.length === 2);
      const next = await until("the next limit", () =>
        web.controller.state().instances.find((i) => (i.atLimit ?? 0) > 0.001),
      );
      web.tab.act({ type: "raise-limit", instanceId: next.id, limit: 1 });
      await until("done", async () => (await web.taskOf(sent))?.finishedAt);
      expect((await web.taskOf(sent))?.status).toBe("done");
      expect(web.service.requests).toHaveLength(3);
      expect(web.controller.state().instances[0]?.atLimit).toBeUndefined();
    },
    LIMIT_MS,
  );

  test(
    "a higher limit in the settings applies right away, and Esc stops the task",
    async () => {
      const web = await start({ costLimit: 0.001 });
      const isAtLimit = () =>
        web.controller.state().instances.some((i) => i.atLimit !== undefined);
      const first = await web.comment("Shorten");
      await until("the limit", isAtLimit);
      await web.user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({
          costLimit: 1,
        }),
      );
      await until("done", async () => (await web.taskOf(first))?.finishedAt);

      // Not the first limit again, because the tab can still show that one.
      await web.user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({
          costLimit: 0.002,
        }),
      );
      await until("setup", async () => {
        const { settings } = web.tab.state();
        return settings["hyperagentic.editor"]?.costLimit === 0.002;
      });
      const console = await web.openConsole("editor-1");
      await console.type("/clear");
      const second = await web.comment("Shorten more", "other");
      await until("the limit", isAtLimit);
      await until("the question", () =>
        console.drawn().includes("May it cost more?"),
      );
      console.type(ESC);
      await until("closed", async () => (await web.taskOf(second))?.finishedAt);
      expect((await web.taskOf(second))?.status).toBe("closed");
    },
    LIMIT_MS,
  );

  test(
    "a model without a price has an unknown cost",
    async () => {
      const web = await start({ model: "no-price/model", costLimit: 0.001 });
      const sent = await web.comment("Shorten");
      await until("done", async () => (await web.taskOf(sent))?.finishedAt);
      const usage = await until("usage", () => {
        const now = web.tab.state().usage;
        return now.total.requests === 3 ? now : null;
      });
      expect(usage.total).toMatchObject({ cost: 0, unknown: 3, input: 3000 });
      expect(web.tab.state().groups[0]?.cost).toBeNull();
    },
    LIMIT_MS,
  );

  test(
    "at the limit of the day, nothing new starts until the user allows more",
    async () => {
      const web = await start();
      await web.user.manageInitiatives.updateInitiative({
        agentLimitPerDay: 0.001,
      });
      await until("setup", () => web.tab.state().dayLimit === 0.001);
      const first = await web.comment("Shorten");
      // It costs more than the limit, and still finishes.
      await until("done", async () => (await web.taskOf(first))?.finishedAt);
      expect((await web.taskOf(first))?.status).toBe("done");

      const second = await web.comment("Shorten more", "other");
      const reason = await until("the reason", () =>
        web.tab.state().groups.find((g) => g.reason),
      );
      expect(reason.reason).toContain("used what they may cost today");
      const console = await web.openConsole("editor-1");
      await until("drawn", () => console.drawn().includes("a/model"));
      console.type("Hello");
      await aMoment();
      console.type(ENTER);
      await until("refused", () => console.drawn().includes("may cost today"));
      expect(web.service.requests).toHaveLength(3);
      expect((await web.taskOf(second))?.finishedAt).toBeUndefined();

      web.tab.act({ type: "allow-today", amount: 1 });
      await until("done", async () => (await web.taskOf(second))?.finishedAt);
      await until("shown", () => web.tab.state().usage.allowedToday === 1);
    },
    LIMIT_MS,
  );

  test(
    "requests of two instances start the same, so that both can use the cache",
    async () => {
      const web = await start();
      await web.user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({
          max: 2,
        }),
      );
      const sent = [
        await web.comment("Shorten", "one"),
        await web.comment("Shorten more", "two"),
      ];
      await until("done", async () =>
        (await Promise.all(sent.map(web.taskOf))).every((t) => t?.finishedAt),
      );
      expect(web.controller.state().instances).toHaveLength(2);
      expect(web.service.requests).toHaveLength(6);
      const starts = web.service.requests.map((r) =>
        JSON.stringify([r.system, r.tools]),
      );
      expect(new Set(starts).size).toBe(1);
      for (const word of ["editor-1", web.initiativeId, "sig-"]) {
        expect(starts[0]).not.toContain(word);
      }
    },
    LIMIT_MS,
  );
});

/** Typing to agents in their consoles, with real instances and a service that plays the model. */
import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./support/agent-harness.ts";
import { moveTime } from "./support/clock.ts";
import { testDisk } from "./support/memory-disk.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
} from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";
import { aMoment, until } from "./support/turns.ts";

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
  const { controller, crash, setup } = web.connect(
    SLOWER,
    accessTo(service.address),
    await piInstances(),
  );
  const ready = await web.comment("Get ready");
  await until("ready", async () => (await web.taskOf(ready))?.finishedAt);
  await until("idle", () => controller.state().instances[0]?.status === "idle");
  // What comes next is not from the same moment.
  moveTime(1);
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
  return {
    ...web,
    service,
    controller,
    crash,
    setup,
    console,
    type,
    message,
  };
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
      const file = join(project, "notes.txt");
      expect(testDisk.kind(file)).toBeNull();
      await user.finishTasks.finish({
        claimId: other.claimId,
        taskIds: other.tasks.map((t) => t.id),
        result: "done",
        summary: "Rebuilt",
      });
      await message("Write it down");
      expect(await testDisk.read(file)).toBe("from the editor");
    },
    LIMIT_MS,
  );

  test(
    "Esc stops the answer, and unsent text stays when a task arrives or a message is refused",
    async () => {
      const answers = Promise.withResolvers<void>();
      cleanups.push(async () => answers.resolve());
      const {
        comment,
        type,
        message,
        taskOf,
        console,
        controller,
        openConsole,
        user,
        setup,
      } = await openEditor(async ({ last, taskIds }) => {
        if (last.includes("slow")) await answers.promise;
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

      // A message that is refused is not lost either.
      await user.manageInitiatives.updateInitiative({
        agentLimitPerDay: 0.001,
      });
      await until("the limit", () => setup()?.dayProblem);
      console.type(ENTER);
      await until("refused", () => console.drawn().includes("may cost today"));
      const again = await openConsole("editor-1");
      await until("there again", () =>
        again.drawn().includes("half a thought"),
      );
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

/** The instance is played, because Pi only passes on what somebody typed or chose. */
describe("what the controller makes of it", () => {
  const openPlayed = async () => {
    const web = await setUpAgents();
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({ min: 1 }),
    );
    const first = web.connect();
    const editor = await first.instance();
    await until(
      "idle",
      () => first.controller.state().instances[0]?.status === "idle",
    );
    const taskAbout = async (text: string) =>
      (await web.user.readSnapshot.getSnapshot()).signals.find(
        (s) => s.tasks[0]?.message === text,
      )?.tasks[0];
    /** What Pi passes on, after the server saw who pressed the keys. */
    const say = async (message: { text: string; idle?: true }) => {
      const console = await web.openConsole("editor-1");
      console.type(message.text);
      await until("the keys", () => editor.has("console"));
      await editor.call("message", message);
    };
    return { ...web, ...first, editor, taskAbout, say };
  };

  test("a decision links to the message that approved it", async () => {
    const { editor, comment, user, say } = await openPlayed();
    const decide = async () => {
      const { data } = (await editor.call("tool", {
        name: "atelier_apply_change_set",
        input: {
          records: [
            {
              collection: "decisions",
              id: "d1",
              data: {
                title: "Storage",
                verdict: "Use files",
                rationale: "It is simple.",
                status: "accepted",
                affectsNoPage: true,
                approval: { kind: "message" },
              },
            },
          ],
        },
      })) as { readonly data: unknown };
      return JSON.stringify(data);
    };
    // Nobody typed anything about this, whatever the agent says.
    await comment("Decide about the storage");
    await until("task", () => editor.taskIds().length === 1);
    expect(await decide()).toContain("did not type");
    expect(await user.readContent.getRecord("decisions", "d1")).toBeNull();

    await say({ text: "Yes, use files" });
    await decide();
    const decision = await user.readContent.getRecord("decisions", "d1");
    expect(decision?.data).toMatchObject({
      status: "accepted",
      approval: {
        kind: "message",
        id: expect.stringMatching(/^run-\w+\.1$/),
        quote: "Yes, use files",
      },
    });
  });

  test("a message ends with its instance", async () => {
    const { controller, user, taskAbout, say } = await openPlayed();
    await say({ text: "Please wait", idle: true });
    expect((await taskAbout("Please wait"))?.status).toBe("running");
    await controller.stop();
    // Your own listener must not get what was meant for this instance.
    expect(await user.claimTasks.claimNext()).toBeNull();
    expect((await taskAbout("Please wait"))?.status).toBe("closed");
  });

  test("without its instance, a task waits on and continues with the answer", async () => {
    const web = await openPlayed();
    const sent = await web.comment("Add the price", "costs");
    const { editor } = web;
    await until("task", () => editor.taskIds().length === 1);
    const { id } = (await editor.call("ask", {
      taskIds: editor.taskIds(),
      request: {
        title: "Price",
        text: "What does it cost?",
        options: [{ label: "Nothing" }, { label: "Ten euros" }],
      },
    })) as { readonly id: string };
    await web.controller.stop();
    web.crash();
    expect((await web.taskOf(sent))?.status).toBe("waiting");
    // As long as the server knows the first controller, it refuses another one.
    await until(
      "gone",
      async () =>
        Object.keys(await web.user.manageInstances.getActiveAgents()).length ===
        0,
    );
    const second = web.connect();
    const next = await second.instance();
    const answered = await web.fetch(
      `${web.url()}/api/initiatives/${web.initiativeId}/playbooks/hyperagentic/questions/${id}/answer`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ selectedOptionIds: ["option-2"] }),
      },
    );
    expect(answered.status).toBe(200);
    const prompt = await until("the task again", () => next.prompt());
    expect(prompt).toContain("The answer you waited for");
    expect(prompt).toContain("option-2");
    await next.finish("done", "Added");
    expect((await web.taskOf(sent))?.status).toBe("done");
  });
});

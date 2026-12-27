/** Typing to agents in their consoles, with real instances and a service that plays the model. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  accessTo,
  modelService,
  realInstances,
  SLOWER,
  setUpAgents,
  until,
} from "./testing/agent-harness.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
} from "./testing/model-service.ts";

const LIMIT = 20_000;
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
    await realInstances(),
  );
  const ready = await web.comment("Get ready");
  await until("ready", async () => (await web.taskOf(ready))?.finishedAt);
  await until("idle", () => controller.state().instances[0]?.status === "idle");
  const console = await web.openConsole("editor-1");
  await until("drawn", () => console.drawn().includes("a/model"));
  const type = async (text: string, key = ENTER) => {
    console.type(text);
    // Pi takes keys that arrive together for pasted text.
    await Bun.sleep(60);
    console.type(key);
  };
  const message = (text: string) =>
    until(`the task for "${text}"`, async () => {
      const { signals } = await web.user.getSnapshot();
      const found = signals.find((s) => s.items[0]?.message === text);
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
        agent: "editor",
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
      await Bun.sleep(300);
      await type("Who are you?");
      await message("Who are you?");
      expect(service.requests[3]?.messages).toHaveLength(1);
      expect(console.drawn()).not.toContain("not available");
    },
    LIMIT,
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
      const { entries } = await get(`/api/agents/record/${group.id}`);
      expect(
        entries.filter((e: { kind: string }) => e.kind === "user"),
      ).toEqual([
        { kind: "user", text: "Do only the first page" },
        { kind: "user", text: "Is the rest fine?" },
      ]);
    },
    LIMIT,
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
      expect(await user.getRecord("decisions", "d1")).toBeNull();

      await type("Yes, use files");
      await message("Yes, use files");
      expect(service.requests.at(-1)?.last).not.toContain("rror");
      const decision = await user.getRecord("decisions", "d1");
      expect(decision?.data).toMatchObject({
        status: "accepted",
        approval: {
          kind: "message",
          id: expect.stringMatching(/^run-\w+\.1$/),
          quote: "Yes, use files",
        },
      });
    },
    LIMIT,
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
      const other = await user.inInitiative(initiativeId, () =>
        user.startMessage("Rebuild everything", 60_000, {
          agent: "implementer",
          instance: "implementer-1",
        }),
      );
      expect(await user.takeProjectFiles(other.claimId)).toEqual({});
      await type("Write it down");
      await until("it says why it waits", () =>
        controller
          .state()
          .instances[0]?.action?.includes('in use by "Rebuild everything"'),
      );
      const file = Bun.file(join(project, "notes.txt"));
      expect(await file.exists()).toBe(false);
      await user.finishTasks({
        claimId: other.claimId,
        taskIds: other.items.map((i) => i.taskId),
        result: "done",
        summary: "Rebuilt",
      });
      await message("Write it down");
      expect(await file.text()).toBe("from the editor");
    },
    LIMIT,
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
      await Bun.sleep(100);
      console.type(ESC);
      expect(await message("Do something slow")).toMatchObject({
        status: "closed",
        skipped: true,
      });
      await until("idle", () => !controller.state().instances[0]?.groupId);

      console.type("half a thought");
      await Bun.sleep(100);
      const sent = await comment("Shorten the goals");
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      const reloaded = await openConsole("editor-1");
      await until("still there", () =>
        reloaded.drawn().includes("half a thought"),
      );
    },
    LIMIT,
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
      const { signals } = await user.getSnapshot();
      const signal = signals.find((s) => s.items[0]?.message === "Please wait");
      // Your own listener must not get what was meant for this instance.
      expect(await user.claimNextPendingSignal()).toBeNull();
      const now = (await user.getSnapshot()).signals.find(
        (s) => s.id === signal?.id,
      );
      expect(now?.tasks?.[0]?.status).toBe("closed");
    },
    LIMIT,
  );

  /** An agent that asks for a price, and then writes it into a page that waits for it. */
  const asking = async () => {
    const editor = await openEditor(({ messages, last, taskIds }) => {
      const isNew = messages.at(-1)?.role === "user";
      if (last === "Thanks") return "You are welcome.";
      if (isNew && last.includes("price") && !last.includes("waited for")) {
        return {
          tool: "atelier_ask",
          input: {
            taskIds,
            question: {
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
    await editor.user.upsertPage({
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
      fetch(
        `${editor.url()}/api/ext/hyperagentic-software/questions/${id}/answer`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-atelier-initiative": editor.initiativeId,
          },
          body: JSON.stringify({ selectedOptionIds: ["option-2"] }),
        },
      );
    const signals = async () => (await editor.user.getSnapshot()).signals;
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
        Object.values((await user.getSnapshot()).taskHoldups ?? {}).some((r) =>
          r.includes("which waits for your answer"),
        ),
      );
      console.type("\x1b[B");
      await Bun.sleep(60);
      console.type(ENTER);
      await until("done", async () => (await taskOf(sent))?.finishedAt);
      const task = await taskOf(sent);
      expect(task?.summary).toContain("Ten euros");
      expect(task?.waitingPages).toBeUndefined();
      const question = await user.getRecord("questions", id);
      expect(question?.data).toMatchObject({
        status: "answered",
        answer: { selectedOptionIds: ["option-2"], answeredIn: "browser" },
      });
      await until("next", async () => (await taskOf(next))?.finishedAt);
      expect(
        (await signals()).some((s) => s.items[0]?.action === "answer-question"),
      ).toBe(false);
      expect(
        service.requests.filter((r) => r.last.includes("Ten euros")),
      ).toHaveLength(1);
    },
    LIMIT,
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
        (await signals()).some((s) => s.items[0]?.action === "answer-question"),
      ).toBe(false);
      // The editor of Pi is back, so what is typed now is a message.
      await type("Thanks");
      expect((await message("Thanks")).status).toBe("done");
    },
    LIMIT,
  );

  test(
    "without its instance, a task waits on and continues with the answer",
    async () => {
      const web = await asking();
      await web.controller.stop();
      web.crash();
      expect((await web.taskOf(web.sent))?.status).toBe("waiting");
      const second = web.connect(
        SLOWER,
        accessTo(web.service.address),
        await realInstances(),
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
    LIMIT,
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
      expect((await user.getRecord("questions", id))?.data.status).toBe("open");
    },
    LIMIT,
  );
});

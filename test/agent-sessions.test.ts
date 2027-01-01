/** Which tasks an instance gets together, and when it keeps its context. */
import { afterEach, describe, expect, test } from "bun:test";
import type { RoleSettings } from "../src/model/index.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/model/plans/index.ts";
import {
  accessTo,
  cleanUpAgents,
  type FakeInstance,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./support/agent-harness.ts";
import { finishCall } from "./support/model-service.ts";
import { aMoment, until } from "./support/turns.ts";

afterEach(cleanUpAgents);

interface Told {
  readonly prompt: string;
  readonly fresh: boolean;
}

async function start(
  editor: Partial<RoleSettings> = {},
  /** A minute of idle time. */
  minuteMs = 60_000,
) {
  const web = await setUpAgents();
  const change = (settings: Partial<RoleSettings>) =>
    web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => settings,
    );
  await change(editor);
  const page = (slug: string, body: string) =>
    web.user.savePage.upsertPage({
      slug,
      phase: "discover",
      pageType: "note",
      title: slug,
      summary: "",
      body,
    });
  await page("goals", "The price is 10.");
  await page("roles", "Everybody.");
  const running = web.connect({ minuteMs });
  const { instances } = running;
  const tasksOf = (i: FakeInstance) =>
    i.told.filter((t) => t.name === "task").map((t) => t.data as Told);
  /** Every task that an instance got, in the order of the instances. */
  const all = () =>
    instances.flatMap((i) => tasksOf(i).map((t) => ({ ...t, instance: i })));
  const add = (body: string, slug = "goals") =>
    web.user.comments.addComment({
      phase: "discover",
      target: { kind: "page", id: slug },
      body,
      author: "human",
      agent: "hyperagentic.editor",
    });
  const send = async () => {
    const signal = await web.user.comments.sendQueuedComments();
    if (!signal) throw new Error("Nothing was sent");
    return signal;
  };
  const reply = async (id: string, body: string, agent?: string) => {
    const comment = await web.user.comments.replyToComment(id, {
      body,
      ...(agent ? { agent } : {}),
    });
    return { comment, signal: await send() };
  };
  /** The next task that somebody gets. */
  const next = async (count: number) =>
    until(`task ${count}`, () => all()[count - 1]);
  const complete = async (instance: FakeInstance, summary = "Done") => {
    await instance.finish("done", summary);
    instance.settle();
    const { instanceId } = instance.setup;
    await until(
      "idle",
      () =>
        !running.isClaiming() &&
        running.controller
          .state()
          .instances.some((i) => i.id === instanceId && i.status === "idle"),
    );
  };
  return {
    ...web,
    ...running,
    change,
    page,
    all,
    add,
    send,
    reply,
    next,
    complete,
  };
}

const idsOf = ({ prompt }: Told) =>
  [...prompt.matchAll(/^## Task (\S+):/gm)].map((m) => m[1]);

describe("comments that are sent together", () => {
  test("one instance gets those about one page, and each gets its own result", async () => {
    const web = await start({ max: 2 });
    for (const body of ["One", "Two", "Three"]) await web.add(body);
    await web.add("Other", "roles");
    const { id } = await web.send();
    const first = await web.next(1);
    const other = await web.next(2);
    expect(idsOf(first)).toEqual([`${id}.1`, `${id}.2`, `${id}.3`]);
    expect(idsOf(other)).toEqual([`${id}.4`]);
    expect(other.fresh).toBe(true);
    expect(other.instance).not.toBe(first.instance);

    const { instance } = first;
    await instance.finish("done", "Did one", [`${id}.1`]);
    // The second one needs the user, so the third comes first.
    const ask = () =>
      instance.call("ask", {
        taskIds: [`${id}.2`],
        request: { title: "Price", text: "Which?", options: [] },
      });
    await expect(ask()).rejects.toThrow(`First finish ${id}.3`);
    await instance.finish("failed", "Not possible", [`${id}.3`]);
    await ask();
    const tasks = (await web.user.readSnapshot.getSnapshot()).signals.find(
      (s) => s.id === id,
    )?.tasks;
    expect(tasks?.map((t) => [t.status, t.summary]).slice(0, 3)).toEqual([
      ["done", "Did one"],
      ["waiting", undefined],
      ["failed", "Not possible"],
    ] as never);
  });
});

describe("a reply", () => {
  test("continues in the instance that knows the thread, and hears what changed", async () => {
    const web = await start({ max: 2, idleMinutes: 30 }, 1000);
    const root = await web.add("Shorten the goals");
    await web.send();
    const { instance } = await web.next(1);
    await instance.call("tool", {
      name: "atelier_read",
      input: { ids: ["page:goals", "page:roles"] },
    });
    await web.complete(instance, "Shortened them");
    // Something else does not take the context away while there is room for one more.
    await web.comment("Unrelated", "goals");
    const unrelated = await web.next(2);
    expect(unrelated.instance).not.toBe(instance);
    expect(unrelated.fresh).toBe(true);
    await web.complete(unrelated.instance);

    await web.page("goals", "The price is 30.");
    await web.reply(root.id, "Even shorter");
    const again = await until(
      "the reply",
      () => web.all().filter((t) => t.instance === instance)[1],
    );
    expect(again.fresh).toBe(false);
    expect(again.prompt).toContain("somebody changed page:goals. Read");
    expect(again.prompt).toContain("saved for earlier tasks may be gone");
    expect(again.prompt).toContain("Even shorter");
    // It knows the thread already.
    expect(again.prompt).not.toContain("Shortened them");
    await web.complete(instance);
    await web.reply(root.id, "And again");
    const third = await until(
      "the second reply",
      () => web.all().filter((t) => t.instance === instance)[2],
    );
    expect(third.prompt).toContain("Nothing that you read in Atelier has");
  });

  test("gets the thread and an empty context after the time limit", async () => {
    const web = await start({ min: 1, idleMinutes: 1 });
    const root = await web.add("Shorten the goals");
    await web.send();
    const { instance } = await web.next(1);
    await web.complete(instance, "Shortened them");
    await web.untilLater("an empty context", () => instance.has("clear"));
    await web.reply(root.id, "Even shorter");
    const again = await web.next(2);
    expect(again.instance).toBe(instance);
    expect(again.fresh).toBe(true);
    expect(again.prompt).toContain(
      "- User: Shorten the goals\n  Done: Shortened them",
    );
  });

  test("starts with an empty context after the model or the instructions changed", async () => {
    const web = await start();
    const root = await web.add("Shorten the goals");
    await web.send();
    const { instance } = await web.next(1);
    await web.complete(instance);
    let count = 1;
    for (const change of [
      { model: "b/model" },
      { additionalInstructions: "Be brief" },
    ]) {
      await web.change(change);
      await until("reload", () => {
        const told = instance.told.findLast((t) => t.name === "reload");
        return JSON.stringify(told?.data ?? "").includes(
          Object.values(change)[0] as string,
        );
      });
      await web.reply(root.id, "Even shorter");
      const again = await web.next(++count);
      expect(again.fresh).toBe(true);
      await web.complete(instance);
    }
    await web.reply(root.id, "Once more");
    expect((await web.next(++count)).fresh).toBe(false);
  });

  test("goes to the agent that had the thread last, unless another one is chosen", async () => {
    const web = await start();
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.architect"],
      () => ({
        model: "a/model",
      }),
    );
    const root = await web.user.comments.addComment({
      phase: "discover",
      target: { kind: "page", id: "goals" },
      body: "Weigh the options",
      author: "human",
      agent: "hyperagentic.architect",
    });
    await web.send();
    const { instance } = await web.next(1);
    expect(instance.setup.role.id).toBe("hyperagentic.architect");
    // A reply waits for what comes before it in the thread.
    const early = await web.reply(root.id, "Also the price");
    await aMoment();
    const snapshot = await web.user.readSnapshot.getSnapshot();
    expect(snapshot.taskHoldups?.[`${early.signal.id}.1`]).toContain(
      "After your earlier comment in this thread",
    );
    // The reply is next in line, so this one is never idle.
    await instance.finish("done", "Weighed them");
    instance.settle();
    const second = await web.next(2);
    expect(second.instance).toBe(instance);
    await web.complete(instance);

    await web.reply(root.id, "Fix the typo", "hyperagentic.editor");
    const third = await until("the editor", () =>
      web.all().find((t) => t.instance.setup.role.id === "hyperagentic.editor"),
    );
    expect(third.fresh).toBe(true);
    expect(third.prompt).toContain("- User: Also the price");
    await web.complete(third.instance);
    // The next one follows the last agent again.
    await web.reply(early.comment.id, "And this");
    const fourth = await until(
      "the editor again",
      () =>
        web
          .all()
          .filter((t) => t.instance.setup.role.id === "hyperagentic.editor")[1],
    );
    expect(fourth.fresh).toBe(false);
    await web.complete(fourth.instance);
    // If that agent is off, the usual rules decide.
    await web.user.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({
        active: false,
      }),
    );
    await until("off", async () => {
      const { agents } = await web.user.readSnapshot.getSnapshot();
      return !agents?.running.includes("hyperagentic.editor");
    });
    await web.reply(root.id, "One more");
    expect(await web.user.claimTasks.claimNext()).toMatchObject({
      tasks: [
        { thread: { earlier: expect.stringContaining("Weigh the options") } },
      ],
    });
  });
});

test("Pi keeps the context for a reply, and empties it for something else", async () => {
  const service = modelService(({ taskIds }) =>
    finishCall(taskIds, "done", "Shortened them"),
  );
  const web = await setUpAgents();
  const { controller } = web.connect(
    SLOWER,
    accessTo(service.address),
    await piInstances(),
  );
  const done = async (sent: Awaited<ReturnType<typeof web.comment>>) => {
    await until("done", async () => (await web.taskOf(sent))?.finishedAt);
    await until("idle", () =>
      controller.state().instances.every((i) => i.status === "idle"),
    );
  };
  const root = await web.comment("Shorten the goals");
  await done(root);
  expect(controller.state().instances[0]?.contextTokens).toBeGreaterThan(0);
  const comment = await web.user.comments.replyToComment(root.id, {
    body: "Again",
  });
  const signal = await web.user.comments.sendQueuedComments();
  if (!signal) throw new Error("Nothing was sent");
  await done({ id: comment.id, signal });
  await done(await web.comment("Something else", "roles"));
  const [first, second, third] = service.requests;
  expect(service.requests).toHaveLength(3);
  // The same start, so that the provider still has it cached.
  expect(second?.messages.slice(0, first?.messages.length)).toEqual(
    first?.messages as never,
  );
  expect(second?.messages.length).toBeGreaterThan(2);
  expect(third?.messages).toHaveLength(1);
}, 20_000);

test("a plan step starts with an empty context after the step before it", async () => {
  const service = modelService(({ taskIds }) =>
    finishCall(taskIds, "done", "Renamed them"),
  );
  const web = await setUpAgents();
  const { controller } = web.connect(
    SLOWER,
    accessTo(service.address),
    await piInstances(),
  );
  const step = (id: string, dependsOn: string[] = []) => ({
    id,
    title: `Rename part ${id}`,
    role: "hyperagentic.implementer",
    dependsOn,
  });
  await web.user.saveRecord.upsertRecord("plan", {
    title: "Rename a word",
    steps: [step("first"), step("second", ["first"])],
  });
  await web.fetch(
    `${web.url()}/api/initiatives/${web.initiativeId}/playbooks/hyperagentic/plan/execute`,
    { method: "POST", body: "{}" },
  );
  await until("both steps done", async () => {
    const plan = await web.user.readContent.getRecord("plan", "default");
    const data = plan?.data as unknown as ExecutablePlan | undefined;
    return data?.steps.every((s) => s.status === "done");
  });
  // The same instance did both. The editor can have started on the report already.
  expect(
    controller
      .state()
      .instances.filter((i) => i.roleId === "hyperagentic.implementer"),
  ).toHaveLength(1);
  const second = service.requests.find((r) =>
    r.last.includes("Rename part second"),
  );
  expect(second?.messages).toHaveLength(1);
}, 20_000);

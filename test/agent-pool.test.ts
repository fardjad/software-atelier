/** How many instances of an agent run. */
import { afterEach, expect, test } from "bun:test";
import type { RoleSettings } from "../src/model/index.ts";
import {
  cleanUpAgents,
  type FakeInstance,
  setUpAgents,
} from "./support/agent-harness.ts";
import { aMoment, until } from "./support/turns.ts";

afterEach(cleanUpAgents);

async function start(
  editor: Partial<RoleSettings>,
  /** A minute of idle time, much shorter. */
  minuteMs = 60_000,
) {
  const web = await setUpAgents();
  const change = (agent: string, settings: Partial<RoleSettings>) =>
    web.user.manageRoles.changeSharedSettings([agent], () => settings);
  await change("hyperagentic.editor", editor);
  const running = web.connect({ minuteMs });
  const { controller, instances } = running;
  const ids = () => controller.state().instances.map((i) => i.id);
  const working = () => instances.filter((i) => !i.stopped && i.taskIds()[0]);
  const complete = async (instance: FakeInstance) => {
    await instance.finish("done", "Done");
    instance.settle();
  };
  /** Comments on different pages, which do not wait for each other. */
  const send = async (count: number) => {
    const sent = [];
    for (let i = 0; i < count; i++) {
      sent.push(await web.comment(`Shorten ${i}`, `page-${i}`));
    }
    return sent;
  };
  return { ...web, ...running, change, ids, working, complete, send };
}

test("five comments with two editors: two run, three wait, and all finish", async () => {
  const web = await start({ max: 2, idleMinutes: 1 }, 300);
  await web.change("assistant", { min: 1, max: 3, idleMinutes: 1 });
  const sent = await web.send(5);
  await until("two editors", () => web.working().length === 2);
  await aMoment();
  const editors = () => web.ids().filter((id) => id.startsWith("editor"));
  expect(editors()).toEqual(["editor-1", "editor-2"]);
  const statuses = async () =>
    (await Promise.all(sent.map(web.taskOf))).map((t) => t?.status);
  expect((await statuses()).filter((s) => s === "ready")).toHaveLength(3);

  const finished = new Set<string>();
  await until("all done", async () => {
    // On a slow machine, one can be idle for too long, and another one takes its place.
    expect(editors().length).toBeLessThanOrEqual(2);
    for (const instance of web.working()) {
      const [id = ""] = instance.taskIds();
      if (finished.has(id)) continue;
      finished.add(id);
      await web.complete(instance);
    }
    return (await statuses()).every((s) => s === "done");
  });
  // They stop when their idle time is over, and the minimum keeps running.
  await web.untilLater("editors stopped", () => web.ids().length === 1);
  await web.moveOn(400);
  await aMoment();
  expect(web.ids()).toEqual(["assistant-1"]);
});

test("a lower maximum never ends a running task", async () => {
  const web = await start({ max: 2 });
  const [first, second, third] = await web.send(3);
  await until("two editors", () => web.working().length === 2);
  const tab = await web.watch();
  await web.change("hyperagentic.editor", { max: 1 });
  // The controller gets the settings right before the browser does.
  await until(
    "settings",
    () => tab.state().settings["hyperagentic.editor"]?.max === 1,
  );
  await aMoment();
  expect(web.ids()).toHaveLength(2);
  const [one, two] = web.working() as [FakeInstance, FakeInstance];
  await web.complete(one);
  await until("one left", () => web.ids().length === 1);
  // The third task waits, because the maximum still works.
  expect(web.working()).toHaveLength(1);
  await web.complete(two);
  await until(
    "third",
    async () => (await web.taskOf(third as never))?.status === "running",
  );
  expect((await web.taskOf(first as never))?.status).toBe("done");
  expect((await web.taskOf(second as never))?.status).toBe("done");
});

test("the user starts one and shuts one down, and the minimum comes back", async () => {
  const web = await start({ min: 1, max: 2 });
  const tab = await web.watch();
  await until("the minimum", () => web.ids().length === 1);
  tab.act({ type: "start", roleId: "hyperagentic.editor" });
  await until("one more", () => web.ids().length === 2);
  tab.act({ type: "start", roleId: "hyperagentic.editor" });
  await aMoment();
  expect(web.ids()).toHaveLength(2);
  tab.act({ type: "shut-down", instanceId: "editor-1" });
  await until("one less", () => web.ids().join() === "editor-2");
  tab.act({ type: "shut-down", instanceId: "editor-2" });
  await until("a new one", () => web.instances.length === 3);
  // Turning the agent off stops the idle ones as well.
  await web.change("hyperagentic.editor", { active: false });
  await until("none", () => web.ids().length === 0);
});

test("an instance that waits for an answer keeps its place", async () => {
  const web = await start({ max: 1 });
  const [, second] = await web.send(2);
  const editor = await web.instance();
  await until("task", () => editor.taskIds()[0]);
  await editor.call("ask", {
    taskIds: editor.taskIds(),
    request: { title: "Price", text: "Which?", options: [] },
  });
  await aMoment();
  expect(web.ids()).toEqual(["editor-1"]);
  expect((await web.taskOf(second as never))?.status).toBe("ready");
  await web.change("hyperagentic.editor", { max: 2 });
  await until("a second one", () => web.ids().length === 2);
});

test("an instance that somebody types in does not stop", async () => {
  const web = await start({ max: 1, idleMinutes: 1 }, 200);
  const tab = await web.watch();
  tab.act({ type: "start", roleId: "hyperagentic.editor" });
  await until("editor", () => web.ids().length === 1);
  const console = await web.openConsole("editor-1");
  const editor = await web.instance();
  const typed = () =>
    editor.told.filter(
      ({ name, data }) =>
        name === "console" && (data as { type: string }).type === "input",
    ).length;
  for (let i = 0; i < 10; i++) {
    console.type("a");
    await until("typed", () => typed() > i);
    await web.moveOn(50);
  }
  expect(web.ids()).toEqual(["editor-1"]);
  await web.untilLater("stopped", () => web.ids().length === 0);
});

test("changing only maxContextTokens triggers live reload and null context fails closed", async () => {
  const web = await start({ min: 1, max: 1 });
  const editor = await web.instance();
  const reloads = () =>
    editor.told.filter((m) => m.name === "reload") as {
      name: "reload";
      data: { settings: RoleSettings };
    }[];
  expect(reloads()).toHaveLength(0);

  await web.change("hyperagentic.editor", { maxContextTokens: 200_000 });
  await until("reloaded", () => reloads().length === 1);
  expect(reloads()[0]?.data.settings.maxContextTokens).toBe(200_000);
  expect(web.ids()).toEqual(["editor-1"]);

  editor.events.hear("context", { tokens: 12_345 });
  await until(
    "tokens reported",
    () => web.controller.state().instances[0]?.contextTokens === 12_345,
  );
  editor.events.hear("context", { tokens: null });
  await until(
    "tokens invalidated",
    () => web.controller.state().instances[0]?.contextTokens === 0,
  );
});

/** What agents cost, and the limits for it. */
import { afterEach, describe, expect, test } from "bun:test";
import type { RoleSettings } from "../src/model/index.ts";
import {
  accessTo,
  cleanUpAgents,
  modelService,
  piInstances,
  SLOWER,
  setUpAgents,
} from "./support/agent-harness.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
} from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";
import { aMoment, until } from "./support/turns.ts";

afterEach(cleanUpAgents);

const ENTER = "\r";
const ESC = "\x1b";

/** Two calls of a tool, and then a result. */
const working = ({ last, messages, taskIds }: ModelRequest): Answer => {
  const calls = messages.filter((m) => m.role === "tool").length;
  return last === "Hello" || calls >= 2
    ? finishCall(taskIds, "done", "Written")
    : { tool: "atelier_outline", input: {} };
};
/** A new one, so that earlier results of tools do not count. */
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
    // The service says 0.002 for each, and the list of prices would say something else.
    expect(usage.total.cost).toBeCloseTo(0.006, 6);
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
  "at its limit, an agent asks in the console, and goes on or stops",
  async () => {
    const web = await start({ costLimit: 0.001 });
    const sent = await web.comment("Shorten");
    const atLimit = (over: number) =>
      until("the limit", () =>
        web.controller.state().instances.some((i) => (i.atLimit ?? 0) > over),
      );
    await atLimit(0);
    const console = await web.openConsole("editor-1");
    await until("the question", () =>
      console.drawn().includes("May it cost more?"),
    );
    await aMoment();
    expect(web.service.requests).toHaveLength(1);

    // The first choice is twice as much, which is enough for one more request.
    console.type(ENTER);
    await atLimit(0.001);
    await aMoment();
    expect(web.service.requests).toHaveLength(2);
    console.type(ESC);
    await until("closed", async () => (await web.taskOf(sent))?.finishedAt);
    expect((await web.taskOf(sent))?.status).toBe("closed");
  },
  LIMIT_MS,
);

test.each([
  ["the list of prices says it", "b/model", 0],
  ["a model without a price has an unknown one", "no-price/model", 3],
])(
  "if the service does not say the cost, %s",
  async (_what, model, unknown) => {
    const web = await start({ model });
    const sent = await web.comment("Shorten");
    await until("done", async () => (await web.taskOf(sent))?.finishedAt);
    const usage = await until("usage", () => {
      const now = web.tab.state().usage;
      return now.total.requests === 3 ? now : null;
    });
    expect(usage.total).toMatchObject({ unknown, input: 3000 });
    expect(usage.total.cost > 0).toBe(unknown === 0);
    expect(web.tab.state().groups[0]?.cost === null).toBe(unknown > 0);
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

/** The instance is played, because the controller and the server decide this. */
describe("a limit", () => {
  const startPlayed = async (settings: Partial<RoleSettings> = {}) => {
    const web = await setUpAgents();
    const change = (next: Partial<RoleSettings>) =>
      web.user.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => next,
      );
    await change(settings);
    const running = web.connect();
    const tab = await web.watch();
    return { ...web, ...running, tab, change };
  };

  test("holds an agent until it is raised, for the task or in the settings", async () => {
    const web = await startPlayed({ costLimit: 0.001 });
    await web.comment("Shorten");
    const editor = await web.instance();
    await until("the task", () => editor.prompt());
    const goesOn = (times: number) =>
      until(
        "it goes on",
        () => editor.told.filter((t) => t.name === "goOn").length === times,
      );
    const mayAsk = () => editor.call("mayAsk", null);
    const shown = () => web.controller.state().instances[0];
    expect(await mayAsk()).toEqual({});

    editor.spend(0.002);
    expect(await mayAsk()).toEqual({ over: { limit: 0.001, spent: 0.002 } });
    expect(shown()).toMatchObject({ status: "waiting", atLimit: 0.001 });
    web.tab.act({ type: "raise-limit", instanceId: "editor-1", limit: 1 });
    await goesOn(1);
    expect(shown()?.status).toBe("working");
    expect(shown()?.atLimit).toBeUndefined();
    expect(await mayAsk()).toEqual({});

    editor.spend(1);
    expect(await mayAsk()).toMatchObject({ over: { limit: 1 } });
    await web.change({ costLimit: 5 });
    await goesOn(2);
    expect(await mayAsk()).toEqual({});
  });

  test("of the day lets running work finish, and starts nothing new until you allow more", async () => {
    const web = await startPlayed();
    await web.user.manageInitiatives.updateInitiative({
      agentLimitPerDay: 0.001,
    });
    await until("the limit", () => web.tab.state().dayLimit === 0.001);
    const first = await web.comment("Shorten");
    const editor = await web.instance();
    await until("the task", () => editor.prompt());
    editor.spend(0.002);
    await until("the limit is reached", () => web.setup()?.dayProblem);
    expect(await editor.call("mayAsk", null)).toEqual({});
    await editor.finish("done", "Shorter");
    editor.settle();
    expect((await web.taskOf(first))?.status).toBe("done");

    await web.comment("Shorten more", "other");
    const held = await until("the reason", () =>
      web.tab.state().groups.find((g) => g.reason),
    );
    expect(held.reason).toContain("used what they may cost today");
    await expect(
      editor.call("message", { text: "Hello", idle: true }),
    ).rejects.toThrow("may cost today");
    expect(editor.prompt()).not.toContain("Shorten more");

    web.tab.act({ type: "allow-today", amount: 1 });
    await until("the second task", () =>
      editor.prompt()?.includes("Shorten more"),
    );
    expect(web.tab.state().usage.allowedToday).toBe(1);
  });
});

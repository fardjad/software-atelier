/** Agents that send the scout with a question. The model is simulated, and Pi is real. */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { AgentSettings } from "./model/index.ts";
import {
  accessTo,
  cleanups,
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
const ASK = "atelier_ask_scout";
const QUESTION = "Read test.log. Which test fails?";

afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const isScout = ({ messages }: ModelRequest) =>
  messages.some((m) => m.text.includes("Another agent asks you this"));

async function start(
  scout: (request: ModelRequest) => Answer | Promise<Answer>,
  settings: Partial<AgentSettings> = {},
  /** Rejected after the first request that the agent sent the scout for. */
  ownKey?: string,
) {
  const service = modelService(
    (request) => {
      if (request.last.includes("Watch the log")) return new Promise(() => {});
      if (isScout(request)) {
        if (ownKey) service.keys.delete(ownKey);
        return scout(request);
      }
      const { messages, last, taskIds } = request;
      return messages.at(-1)?.role === "user"
        ? { tool: ASK, input: { question: QUESTION } }
        : finishCall(taskIds, "done", last.slice(0, 1500));
    },
    { keys: ["sk-test", ...(ownKey ? [ownKey] : [])] },
  );
  const web = await setUpAgents();
  await web.user.changeSharedSettings(["scout"], () => ({
    model: "b/model",
    ...settings,
  }));
  const log = `${"ok\n".repeat(3000)}FAIL price.test: expected 20\n${"ok\n".repeat(3000)}`;
  await Bun.write(join(web.project, "test.log"), log);
  const running = web.connect(
    SLOWER,
    accessTo(service.address, "sk-test", ownKey ? { scout: ownKey } : {}),
    await realInstances(),
  );
  const tab = await web.watch();
  // The only place for a scout is taken by a task of its own.
  await web.comment("Watch the log", "costs", "scout");
  const { active, model } = { active: true, model: "b/model", ...settings };
  if (active && model) {
    await until("a busy scout", () =>
      service.requests.some((r) => r.last.includes("Watch the log")),
    );
  }
  const sent = await web.comment("Fix the test");
  const groups = () => tab.state().groups;
  const task = () =>
    until("the result", async () => {
      const found = await web.taskOf(sent);
      return found?.finishedAt ? found : null;
    });
  const scoutGroup = () => groups().find((g) => g.parentId);
  return { ...web, ...running, service, tab, sent, groups, scoutGroup, task };
}

const grep: (request: ModelRequest) => Answer = ({ messages, last }) =>
  messages.at(-1)?.role === "user"
    ? { tool: "bash", input: { command: "cat test.log; grep FAIL test.log" } }
    : `"${/FAIL [^\n]+/.exec(last)?.[0]}", in test.log`;

test(
  "only the short answer reaches the agent, even if no scout is free",
  async () => {
    const web = await start(grep, { max: 1 });
    const task = await web.task();
    expect(task.summary).toBe('"FAIL price.test: expected 20", in test.log');
    const { requests } = web.service;
    const own = requests.filter(
      (r) => !isScout(r) && !r.last.includes("Watch the log"),
    );
    const scouts = requests.filter(isScout);
    expect(own).toHaveLength(2);
    expect(JSON.stringify(own).length).toBeLessThan(25_000);
    // It starts with an empty context and its own model, and cannot send or edit.
    expect(scouts[0]?.messages).toHaveLength(1);
    expect(scouts[0]?.model).toBe("b/model");
    expect(own[0]?.tools).toContain(ASK);
    expect(own[0]?.system).toContain("ask the scout");
    for (const name of [ASK, "edit", "write"]) {
      expect(scouts[0]?.tools).not.toContain(name);
    }

    const group = await until("the scout is done", () => {
      const found = web.scoutGroup();
      return found?.status === "done" ? found : null;
    });
    const parent = web.groups().find((g) => g.id === group.parentId);
    expect(parent?.title).toBe("Fix the test");
    expect(group.cost).toBeGreaterThan(0);
    const { entries } = (await web.get(`/api/agents/record/${parent?.id}`)) as {
      readonly entries: readonly { readonly kind: string }[];
    };
    expect(entries.find((e) => e.kind === "scout")).toMatchObject({
      question: QUESTION,
      groupId: group.id,
      answer: task.summary,
    });
    expect(entries.some((e) => e.kind === "tool")).toBe(false);
  },
  LIMIT,
);

test(
  "a scout that cannot work says why right away",
  async () => {
    const off = await start(grep, { active: false });
    expect((await off.task()).summary).toMatch(/scout is turned off.*without/s);
  },
  LIMIT,
);

test(
  "a scout without a model does not hold up the agent",
  async () => {
    const web = await start(grep, { model: "" });
    expect((await web.task()).summary).toMatch(/did not answer.*model/s);
  },
  LIMIT,
);

test(
  "a scout whose key is rejected on the way does not wait for a new one",
  async () => {
    const web = await start(grep, {}, "sk-late");
    expect((await web.task()).summary).toMatch(/did not answer.*access/s);
    await until("failed", () => web.scoutGroup()?.status === "failed");
  },
  LIMIT,
);

test(
  "a scout that costs too much ends, and nobody is asked",
  async () => {
    const web = await start(
      () => ({ tool: "bash", input: { command: "echo again" } }),
      { costLimit: 0.0001 },
    );
    expect((await web.task()).summary).toContain("reached its limit");
  },
  LIMIT,
);

test(
  "stopping the agent stops its scout and what the scout started",
  async () => {
    const web = await start(
      ({ messages }) =>
        messages.at(-1)?.role === "user"
          ? {
              tool: "bash",
              input: { command: "echo $$ > pid; sleep 60; echo late" },
            }
          : "Late",
      { max: 1 },
    );
    const pid = await until("the command", async () => {
      const file = Bun.file(join(web.project, "pid"));
      return (await file.exists()) ? Number(await file.text()) : 0;
    });
    web.tab.act({ type: "interrupt", instanceId: "editor-1" });
    expect((await web.task()).status).toBe("closed");
    await until("the scout stopped", () => web.scoutGroup()?.endedAt);
    expect(web.scoutGroup()).toMatchObject({
      status: "closed",
      reason: "The agent that sent it stopped.",
    });
    expect(() => process.kill(pid, 0)).toThrow();
    // The editor can work again, and there is one scout too many.
    await until("one scout", () => {
      const all = web.controller.state().instances;
      return (
        all.map((i) => i.id).join() === "scout-1,editor-1" &&
        all[1]?.status === "idle"
      );
    });
  },
  LIMIT,
);

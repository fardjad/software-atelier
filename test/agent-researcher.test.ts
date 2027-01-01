/** Agents that send the researcher with a question. The model is simulated, and Pi is real. */
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import type { RoleSettings } from "../src/model/index.ts";
import {
  accessTo,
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

const ASK = "atelier_ask_hyperagentic_researcher";
const QUESTION = "Read test.log. Which test fails?";

const isResearcher = ({ messages }: ModelRequest) =>
  messages.some((m) => m.text.includes("Another agent asks you this"));

async function start(
  researcher: (request: ModelRequest) => Answer | Promise<Answer>,
  settings: Partial<RoleSettings> = {},
  /** Rejected after the first request that the agent sent the researcher for. */
  ownKey?: string,
) {
  const service = modelService(
    (request) => {
      if (request.last.includes("Watch the log")) return new Promise(() => {});
      if (isResearcher(request)) {
        if (ownKey) service.keys.delete(ownKey);
        return researcher(request);
      }
      const { messages, last, taskIds } = request;
      return messages.at(-1)?.role === "user"
        ? { tool: ASK, input: { request: QUESTION } }
        : finishCall(taskIds, "done", last.slice(0, 1500));
    },
    { keys: ["sk-test", ...(ownKey ? [ownKey] : [])] },
  );
  const web = await setUpAgents();
  await web.user.manageRoles.changeSharedSettings(
    ["hyperagentic.researcher"],
    () => ({
      model: "b/model",
      ...settings,
    }),
  );
  const log = `${"ok\n".repeat(3000)}FAIL price.test: expected 20\n${"ok\n".repeat(3000)}`;
  await Bun.write(join(web.project, "test.log"), log);
  const running = web.connect(
    SLOWER,
    accessTo(
      service.address,
      "sk-test",
      ownKey ? { "hyperagentic.researcher": ownKey } : {},
    ),
    await piInstances(),
  );
  const tab = await web.watch();
  // The only place for a researcher is taken by a task of its own.
  await web.comment("Watch the log", "costs", "hyperagentic.researcher");
  const { active, model } = { active: true, model: "b/model", ...settings };
  if (active && model) {
    await until("a busy researcher", () =>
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
  const researcherGroup = () => groups().find((g) => g.parentId);
  return {
    ...web,
    ...running,
    service,
    tab,
    sent,
    groups,
    researcherGroup,
    task,
  };
}

const grep: (request: ModelRequest) => Answer = ({ messages, last }) =>
  messages.at(-1)?.role === "user"
    ? { tool: "bash", input: { command: "cat test.log; grep FAIL test.log" } }
    : `"${/FAIL [^\n]+/.exec(last)?.[0]}", in test.log`;

test(
  "only the short answer reaches the agent, even if no researcher is free",
  async () => {
    const web = await start(grep, { max: 1 });
    const task = await web.task();
    expect(task.summary).toBe('"FAIL price.test: expected 20", in test.log');
    const { requests } = web.service;
    const own = requests.filter(
      (r) => !isResearcher(r) && !r.last.includes("Watch the log"),
    );
    const researchers = requests.filter(isResearcher);
    expect(own).toHaveLength(2);
    expect(JSON.stringify(own).length).toBeLessThan(25_000);
    // It starts with an empty context and its own model, and cannot send or edit.
    expect(researchers[0]?.messages).toHaveLength(1);
    // It gets the output as Pi gives it.
    expect(researchers[1]?.last).toContain("[Showing lines ");
    expect(researchers[1]?.last).not.toContain("This output is too long");
    expect(researchers[0]?.model).toBe("b/model");
    expect(own[0]?.tools).toContain(ASK);
    expect(own[0]?.system).toContain("ask the researcher");
    for (const name of [ASK, "edit", "write"]) {
      expect(researchers[0]?.tools).not.toContain(name);
    }

    const group = await until("the researcher is done", () => {
      const found = web.researcherGroup();
      return found?.status === "done" ? found : null;
    });
    const parent = web.groups().find((g) => g.id === group.parentId);
    expect(parent?.title).toBe("Fix the test");
    expect(group.cost).toBeGreaterThan(0);
    const { entries } = (await web.get(`agents/record/${parent?.id}`)) as {
      readonly entries: readonly { readonly kind: string }[];
    };
    expect(entries.find((e) => e.kind === "helper")).toMatchObject({
      name: "Researcher",
      request: QUESTION,
      groupId: group.id,
      answer: task.summary,
    });
    expect(entries.some((e) => e.kind === "tool")).toBe(false);
  },
  LIMIT_MS,
);

test(
  "a researcher that cannot work says why right away",
  async () => {
    const off = await start(grep, { active: false });
    expect((await off.task()).summary).toMatch(
      /researcher is turned off.*without/s,
    );
  },
  LIMIT_MS,
);

test(
  "a researcher without a model does not hold up the agent",
  async () => {
    const web = await start(grep, { model: "" });
    expect((await web.task()).summary).toMatch(/did not answer.*model/s);
  },
  LIMIT_MS,
);

test(
  "a researcher whose key is rejected on the way does not wait for a new one",
  async () => {
    const web = await start(grep, {}, "sk-late");
    expect((await web.task()).summary).toMatch(/did not answer.*access/s);
    await until("failed", () => web.researcherGroup()?.status === "failed");
  },
  LIMIT_MS,
);

test(
  "a researcher that costs too much ends, and nobody is asked",
  async () => {
    const web = await start(
      () => ({ tool: "bash", input: { command: "echo again" } }),
      { costLimit: 0.0001 },
    );
    expect((await web.task()).summary).toContain("reached its limit");
  },
  LIMIT_MS,
);

test(
  "stopping the agent stops its researcher and what the researcher started",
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
    await until("the researcher stopped", () => web.researcherGroup()?.endedAt);
    expect(web.researcherGroup()).toMatchObject({
      status: "closed",
      reason: "The agent that sent it stopped.",
    });
    expect(() => process.kill(pid, 0)).toThrow();
    // The editor can work again, and there is one researcher too many.
    await until("one researcher", () => {
      const all = web.controller.state().instances;
      return (
        all.map((i) => i.id).join() === "researcher-1,editor-1" &&
        all[1]?.status === "idle"
      );
    });
  },
  LIMIT_MS,
);

test(
  "a sent researcher leaves the project files to the agent that sent it",
  async () => {
    let step = 0;
    const answers: string[] = [];
    const web = await start(({ last }) => {
      step++;
      if (step === 1) {
        return { tool: "atelier_project_files", input: { take: true } };
      }
      answers.push(last);
      if (step === 2) {
        return { tool: "atelier_project_files", input: { take: false } };
      }
      return "Checked without taking files.";
    });
    expect((await web.task()).summary).toBe("Checked without taking files.");
    const researchers = web.service.requests.filter(isResearcher);
    expect(researchers[0]?.last).toContain(
      "Do not take the project files, because the agent that sent you takes care of them.",
    );
    expect(answers).toEqual([
      "The agent that sent you takes care of the project files.",
      "The agent that sent you takes care of the project files.",
    ]);
  },
  LIMIT_MS,
);

/** Agents that send the researcher with a question. */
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
import { finishCall, type ModelRequest } from "./support/model-service.ts";
import { LIMIT_MS } from "./support/patience.ts";
import { playedShell } from "./support/played-shell.ts";
import { until } from "./support/turns.ts";

afterEach(cleanUpAgents);

const RESEARCHER = "hyperagentic.researcher";
const ASK = "atelier_ask_hyperagentic_researcher";
const QUESTION = "Read test.log. Which test fails?";

const isResearcher = ({ messages }: ModelRequest) =>
  messages.some((m) => m.text.includes("Another agent asks you this"));

/** Together more than an agent gets, and less than Pi itself cuts. */
const OK = "ok\n".repeat(700);
const FOUND = "FAIL price.test: expected 20\n";

test(
  "only the short answer reaches the agent, even if no researcher is free",
  async () => {
    const service = modelService((request) => {
      const { messages, last, taskIds } = request;
      if (last.includes("Watch the log")) return new Promise(() => {});
      const isNew = messages.at(-1)?.role === "user";
      if (isResearcher(request)) {
        return isNew
          ? {
              tool: "bash",
              input: { command: "cat test.log; grep FAIL test.log" },
            }
          : `"${/FAIL [^\n]+/.exec(last)?.[0]}", in test.log`;
      }
      return isNew
        ? { tool: ASK, input: { request: QUESTION } }
        : finishCall(taskIds, "done", last);
    });
    const shell = playedShell(() => ({
      prints: `${OK}${FOUND}${OK}${FOUND}`,
    }));
    const web = await setUpAgents();
    await web.user.manageRoles.changeSharedSettings([RESEARCHER], () => ({
      model: "b/model",
      max: 1,
    }));
    web.connect(
      SLOWER,
      accessTo(service.address),
      await piInstances({ shell }),
    );
    const tab = await web.watch();
    const groups = () => tab.state().groups;
    // The only place for a researcher is taken by a task of its own.
    await web.comment("Watch the log", "costs", RESEARCHER);
    await until("a busy researcher", () =>
      service.requests.some((r) => r.last.includes("Watch the log")),
    );
    const sent = await web.comment("Fix the test");
    const task = await until("the result", async () => {
      const found = await web.taskOf(sent);
      return found?.finishedAt ? found : null;
    });
    expect(task.summary).toBe('"FAIL price.test: expected 20", in test.log');
    const { requests } = service;
    const own = requests.filter(
      (r) => !isResearcher(r) && !r.last.includes("Watch the log"),
    );
    const researchers = requests.filter(isResearcher);
    expect(own).toHaveLength(2);
    expect(JSON.stringify(own)).not.toContain("ok\\nok");
    // It starts with an empty context and its own model, and cannot send or edit.
    expect(researchers[0]?.messages).toHaveLength(1);
    // It gets the whole output.
    expect(researchers[1]?.last).toContain(`${OK}${FOUND}${OK}${FOUND}`);
    expect(researchers[0]?.model).toBe("b/model");
    expect(own[0]?.tools).toContain(ASK);
    expect(own[0]?.system).toContain("ask the researcher");
    for (const name of [ASK, "edit", "write"]) {
      expect(researchers[0]?.tools).not.toContain(name);
    }

    const group = await until("the researcher is done", () => {
      const found = groups().find((g) => g.parentId);
      return found?.status === "done" ? found : null;
    });
    const parent = groups().find((g) => g.id === group.parentId);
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

/** The instances are played, because the controller decides all of this. */
describe("a researcher that is sent", () => {
  async function start(settings: Partial<RoleSettings> = {}) {
    const web = await setUpAgents();
    await web.user.manageRoles.changeSharedSettings([RESEARCHER], () => ({
      model: "b/model",
      max: 1,
      ...settings,
    }));
    const running = web.connect();
    const tab = await web.watch();
    /** An editor with a task, which sends the researcher. */
    const send = async () => {
      await web.comment("Fix the test");
      const editor = await until("the editor", () =>
        running.instances.find(
          (i) => i.setup.role.id === "hyperagentic.editor" && i.prompt(),
        ),
      );
      const answer = editor.call("send", {
        roleId: RESEARCHER,
        request: QUESTION,
      });
      // A test looks at it later than it can fail.
      answer.catch(() => {});
      return answer;
    };
    const researcher = () =>
      until("the researcher", () =>
        running.instances.find((i) => i.prompt()?.includes(QUESTION)),
      );
    const group = () => tab.state().groups.find((g) => g.parentId);
    return { ...web, ...running, tab, send, researcher, group };
  }

  test.each([
    ["is turned off", { active: false }, /is turned off\. Go on without it/],
    ["has no model", { model: "" }, /did not answer.*model.*without it/],
  ])("says so at once if it %s", async (_what, settings, problem) => {
    const web = await start(settings);
    await expect(web.send()).rejects.toThrow(problem);
  });

  test("does not wait for a new key if its own is rejected", async () => {
    const web = await start();
    const answer = web.send();
    (await web.researcher()).events.hear("settled", {
      aborted: false,
      text: "",
      rejectedKey: "sk-late",
    });
    await expect(answer).rejects.toThrow("It has no access to its model");
    await until("failed", () => web.group()?.status === "failed");
  });

  test("ends at its limit, and nobody is asked", async () => {
    const web = await start({ costLimit: 0.0001 });
    const answer = web.send();
    const researcher = await web.researcher();
    expect(await researcher.call("mayAsk", null)).toEqual({});
    researcher.spend(0.002);
    expect(await researcher.call("mayAsk", null)).toHaveProperty("over");
    await expect(answer).rejects.toThrow("reached its limit");
    expect(researcher.has("interrupt")).toBe(true);
    expect(web.controller.state().instances.some((i) => i.atLimit)).toBe(false);
  });

  test("stops with the agent that sent it", async () => {
    const web = await start();
    await web.comment("Watch the log", "costs", RESEARCHER);
    await until("a busy researcher", () => web.instances[0]?.prompt());
    const answer = web.send();
    const researcher = await web.researcher();
    web.tab.act({ type: "interrupt", instanceId: "editor-1" });
    await expect(answer).rejects.toThrow("The agent that sent it stopped");
    expect(researcher.has("interrupt")).toBe(true);
    await until("closed", () => web.group()?.endedAt);
    expect(web.group()).toMatchObject({
      status: "closed",
      reason: "The agent that sent it stopped.",
    });
    // The editor can work again, and there is one researcher too many.
    await until("one researcher", () => {
      const all = web.controller.state().instances;
      return (
        all.map((i) => i.id).join() === "researcher-1,editor-1" &&
        all[1]?.status === "idle"
      );
    });
  });

  test("leaves the project files to the agent that sent it", async () => {
    const web = await start();
    void web.send();
    const researcher = await web.researcher();
    expect(researcher.prompt()).toContain("Do not take the project files");
    for (const input of [{}, { release: true }]) {
      expect(await researcher.call("place", input)).toEqual({
        note: "The agent that sent you takes care of the project files.",
      });
    }
  });
});

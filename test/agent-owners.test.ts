/** Whose external agent it is, and whose work it gets. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { IssuedKey } from "../src/application/access/index.ts";
import {
  EVERYTHING,
  type ExternalAgentState,
  externalAgentIdOf,
  type Signal,
  type Task,
} from "../src/model/index.ts";
import { until } from "./support/agent-harness.ts";
import { type ListenerWork, webAppWithLogin } from "./support/web-app.ts";
import { savedFile } from "./support/workspace.ts";

const FIRST = "/api/initiatives/first";
const PLAYBOOK = `${FIRST}/playbooks/hyperagentic`;

let web: Awaited<ReturnType<typeof webAppWithLogin>>;
/** Sam is the admin who runs the web app. */
let sam: { browser: IssuedKey; cli: IssuedKey };
let ann: typeof sam;
beforeEach(async () => {
  web = await webAppWithLogin();
  sam = { browser: web.keys.admin, cli: web.keys.cli };
  const browser = await web.invite("Ann", { lists: EVERYTHING });
  ann = { browser, cli: await web.make("cli", undefined, browser) };
});
afterEach(() => web[Symbol.asyncDispose]());

const idOf = (who: typeof sam, name = "owl") =>
  externalAgentIdOf(name, who.browser.key.person);
const snapshot = () => web.json(sam.browser, "GET", FIRST);
const agents = async (): Promise<readonly ExternalAgentState[]> =>
  (await snapshot()).agents.external;
const allTasks = async (): Promise<readonly Task[]> =>
  (await snapshot()).signals.flatMap((s: Signal) => s.tasks);
const send = (who: typeof sam, message: string, chosenAgent?: string) =>
  web.json(who.browser, "POST", `${FIRST}/signals`, {
    tasks: [
      {
        action: "comment",
        phase: "discuss",
        message,
        ...(chosenAgent ? { chosenAgent } : {}),
      },
    ],
  }) as Promise<Signal>;
const messages = (work: Signal | null) => work?.tasks.map((t) => t.message);
const choose = (who: typeof sam, { id, tasks }: Signal, agent: string) =>
  web.json(who.browser, "POST", `${FIRST}/signals/${id}/agent`, {
    taskId: tasks[0]?.id,
    agent,
  });
const change = (who: typeof sam, id: string, profile: object) =>
  web.json(
    who.browser,
    "PATCH",
    `${FIRST}/external-agents/${encodeURIComponent(id)}`,
    { name: "Owl", roles: [], ...profile },
  );
const finish = async (
  who: typeof sam,
  work: ListenerWork | null,
  ...how: string[]
) => {
  const { error } = await web.command(who.cli, [
    "finish",
    work?.tasks[0]?.id ?? "",
    "--claim",
    work?.claimId ?? "",
    ...(how.length > 0 ? how : ["--as", "done", "--summary", "Done"]),
  ]);
  expect(error).toBeUndefined();
};
const holdup = async (signal: Signal) =>
  (await snapshot()).taskHoldups?.[signal.tasks[0]?.id ?? ""];

test("work is offered again at once when the key of its agent ends", async () => {
  await web.listen(ann.cli, { shared: true });
  await send(sam, "For Ann", idOf(ann));
  const work = await web.listen(ann.cli, { shared: true });
  expect(messages(work)).toEqual(["For Ann"]);
  const status = async () => (await allTasks())[0]?.status;

  // The key of somebody else makes no difference.
  await web.access.manageKeys.end(sam.browser.key.id, sam.cli.key.id);
  await Bun.sleep(50);
  expect(await status()).toBe("running");

  await web.access.managePeople.remove(
    sam.browser.key.id,
    ann.browser.key.person,
  );
  await until("the work to be free", async () =>
    (await status()) === "ready" ? true : undefined,
  );
});

describe("two agents with the same name", () => {
  test("stay apart, and each gets only the work of its owner", async () => {
    await web.listen(sam.cli);
    await web.listen(ann.cli);
    expect(await agents()).toMatchObject([
      { id: idOf(sam), owner: { name: "Sam" } },
      { id: idOf(ann), owner: { name: "Ann" } },
    ]);
    await send(ann, "From Ann");
    expect(await web.listen(sam.cli)).toBeNull();
    expect(messages(await web.listen(ann.cli))).toEqual(["From Ann"]);
    const [task] = await allTasks();
    expect(task?.agent).toBe(idOf(ann));
  });

  test("a task without a choice waits, and says why", async () => {
    await web.listen(ann.cli, { shared: true });
    const signal = await send(sam, "From Sam");
    expect(await web.listen(ann.cli, { shared: true })).toBeNull();
    expect(await holdup(signal)).toContain("choose an agent");
    await choose(sam, signal, idOf(ann));
    expect(messages(await web.listen(ann.cli, { shared: true }))).toEqual([
      "From Sam",
    ]);
  });
});

describe("a private agent", () => {
  test("gets work only from its owner, also not from an admin", async () => {
    await web.listen(ann.cli);
    const chosen = await send(sam, "From Sam", idOf(ann));
    expect(await web.listen(ann.cli)).toBeNull();
    expect(await holdup(chosen)).toContain("private to Ann");
    const open = await send(sam, "Also from Sam");
    await expect(choose(sam, open, idOf(ann))).rejects.toThrow(
      "private to Ann",
    );
    // Its owner cannot take it either, because the words are not hers.
    await expect(choose(ann, open, idOf(ann))).rejects.toThrow("403");
    await send(ann, "From Ann", idOf(ann));
    expect(messages(await web.listen(ann.cli))).toEqual(["From Ann"]);
  });

  test("a command can name it without the owner", async () => {
    await web.listen(sam.cli);
    await web.listen(ann.cli);
    await send(ann, "From Ann", "owl");
    expect((await allTasks())[0]?.chosenAgent).toBe(idOf(ann));
  });

  test("gets the answer of its owner, and the one of somebody else once she sends it", async () => {
    for (const [id, by] of [
      ["own", ann],
      ["other", sam],
    ] as const) {
      await web.listen(ann.cli);
      await send(ann, id);
      const work = await web.listen(ann.cli);
      const taskId = work?.tasks[0]?.id ?? "";
      await web.useCases.contentChanges.inInitiative("first", () =>
        web.useCases.saveRecord.upsertRecord(
          "questions",
          { title: "Which?" },
          id,
        ),
      );
      await finish(ann, work, "--waits-for", `questions/${id}`);
      await web.json(by.browser, "POST", `${PLAYBOOK}/questions/${id}/answer`, {
        freeText: "A",
      });
      if (by === sam) {
        expect(await web.listen(ann.cli)).toBeNull();
        const task = (await allTasks()).find((t) => t.id === taskId);
        expect(task?.sender?.map((s) => s.name)).toEqual(["Ann", "Sam"]);
        expect(task?.waitsForSenderSince).toBeString();
        await web.json(
          ann.browser,
          "POST",
          `${FIRST}/signals/${work?.id}/send-waiting`,
          { taskIds: [taskId] },
        );
      }
      const back = await web.listen(ann.cli);
      expect(back?.tasks[0]?.id).toBe(taskId);
      await finish(ann, back);
    }
  });

  test("a task that somebody answers who may not send work waits", async () => {
    const bob = await web.invite("Bob", {
      lists: {
        allow: [{ permission: "read" }, { permission: "decide" }],
        block: [],
      },
    });
    await web.listen(ann.cli, { shared: true });
    await send(ann, "Ask", idOf(ann));
    const work = await web.listen(ann.cli, { shared: true });
    await web.useCases.contentChanges.inInitiative("first", () =>
      web.useCases.saveRecord.upsertRecord("questions", { title: "?" }, "q"),
    );
    await web.command(ann.cli, [
      "finish",
      work?.tasks[0]?.id ?? "",
      "--claim",
      work?.claimId ?? "",
      "--waits-for",
      "questions/q",
    ]);
    await web.json(bob, "POST", `${PLAYBOOK}/questions/q/answer`, {
      freeText: "A",
    });
    expect((await allTasks())[0]).toMatchObject({
      status: "ready",
      waitsForSenderSince: expect.any(String),
    });
    expect(await web.listen(ann.cli, { shared: true })).toBeNull();
  });
});

describe("a shared agent", () => {
  test("becomes private or shared only through its owner, and that holds", async () => {
    const work = async (shared: boolean) => web.listen(ann.cli, { shared });
    await work(true);
    expect(await agents()).toMatchObject([{ shared: true }]);
    await expect(change(sam, idOf(ann), { shared: false })).rejects.toThrow(
      "Only Ann",
    );
    // It repeats the command that it got.
    await send(sam, "One", idOf(ann));
    const one = await work(true);
    expect(one?.nextStep.listenAgain).toContain("--agent owl");
    expect(one?.nextStep.listenAgain).toContain("--shared");

    await finish(ann, one);

    const two = await send(sam, "Two", idOf(ann));
    await change(ann, idOf(ann), { shared: false });
    expect(await work(true)).toBeNull();
    expect((await agents())[0]?.shared).toBeUndefined();
    expect(await holdup(two)).toContain("private to Ann");
    // It waits until somebody chooses another one.
    await web.listen(sam.cli);
    await choose(sam, two, idOf(sam));
    expect(messages(await web.listen(sam.cli))).toEqual(["Two"]);
  });

  test("a grilling goes on with the agent that somebody chose instead", async () => {
    await web.useCases.contentChanges.inInitiative("first", () =>
      web.useCases.savePage.upsertPage({
        slug: "login",
        phase: "discuss",
        pageType: "note",
        title: "Login",
        summary: "",
        body: "Text",
      }),
    );
    await web.listen(ann.cli, { shared: true });
    await web.listen(sam.cli);
    await web.json(sam.browser, "POST", `${PLAYBOOK}/grillings`, {
      page: "login",
      agent: idOf(ann),
    });
    await change(ann, idOf(ann), { shared: false });
    const [signal] = (await snapshot()).signals as readonly Signal[];
    if (!signal) throw new Error("The round was not sent.");
    expect(await web.listen(ann.cli, { shared: true })).toBeNull();
    await choose(sam, signal, idOf(sam));
    const round = await web.listen(sam.cli);
    const { error } = await web.command(sam.cli, [
      "hyperagentic",
      "save-grilling-round",
      "--initiative",
      "first",
      "--json",
      JSON.stringify({
        page: "login",
        summary: "Looked",
        questions: [{ id: "q1", title: "Which?" }],
      }),
    ]);
    expect(error).toBeUndefined();
    await web.command(sam.cli, [
      "finish",
      round?.tasks[0]?.id ?? "",
      "--claim",
      round?.claimId ?? "",
      "--as",
      "done",
      "--summary",
      "Done",
    ]);
    await web.json(sam.browser, "POST", `${PLAYBOOK}/questions/q1/answer`, {
      freeText: "A",
    });
    expect((await allTasks()).at(-1)?.chosenAgent).toBe(idOf(sam));
    expect(await web.listen(sam.cli)).not.toBeNull();
  });
});

describe("an agent from before the login", () => {
  test("is forgotten, and a task for it waits for another choice", async () => {
    await web.useCases.manageExternalAgents.announceExternalAgent({
      id: "owl",
      name: "Owl",
      initiativeId: "first",
    });
    expect(await agents()).toEqual([]);
    await web.listen(sam.cli);
    const old = await web.useCases.contentChanges.inInitiative("first", () =>
      web.useCases.sendSignal.emit({
        tasks: [
          {
            action: "comment",
            phase: "discuss",
            message: "Old",
            chosenAgent: "owl",
          },
        ],
      }),
    );
    const file = savedFile(web.dir, ".local", "signals.json");
    const saved = await file.json();
    for (const signal of saved.signals ?? saved) {
      for (const task of signal.tasks) task.beforeLogin = true;
    }
    await file.write(JSON.stringify(saved));
    expect(await web.listen(sam.cli)).toBeNull();
    expect(await holdup(old)).toContain("owl, which is not listening");
    // Work from before counts as that of whoever runs the web app.
    await choose(sam, old, idOf(sam));
    expect(messages(await web.listen(sam.cli))).toEqual(["Old"]);
  });
});

test("only its owner or an admin removes an agent", async () => {
  await web.useCases.manageExternalAgents.announceExternalAgent(
    {
      id: idOf(ann),
      owner: { actorId: ann.browser.key.person, name: "Ann" },
      name: "Owl",
      initiativeId: "first",
    },
    -1,
  );
  const bob = await web.invite("Bob", { lists: EVERYTHING });
  const path = `${FIRST}/external-agents/${encodeURIComponent(idOf(ann))}`;
  await expect(web.json(bob, "DELETE", path)).rejects.toThrow("Only Ann");
  await web.json(sam.browser, "DELETE", path);
  expect(await agents()).toEqual([]);
});

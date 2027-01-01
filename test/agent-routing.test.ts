import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  localNameOf,
  type NewTask,
  type TaskResultKind,
} from "../src/model/index.ts";
import type { ExecutablePlan } from "../src/playbooks/hyperagentic/model/plans/index.ts";
import { actorOfSam, openAsSam } from "./support/signed-in.ts";
import { appOfSam } from "./support/web-app.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const ALL = [
  "assistant",
  "hyperagentic.architect",
  "hyperagentic.researcher",
  "hyperagentic.editor",
  "hyperagentic.engineer",
  "hyperagentic.implementer",
  "hyperagentic.reviewer",
];

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-routing-"));
  dirs.push(dir);
  const events = new InMemoryEventBus();
  const open = (origin: "browser" | "cli" = "browser") =>
    openAsSam(dir, events, { origin });
  const useCases = open();
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const { app } = await appOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const { initiative: first } = await useCases.readSnapshot.getSnapshot();
  const home = first.id;

  /** Says which agents run, as a controller would. */
  const activate = (
    agents: readonly string[] = ALL,
    { instances = ALL, noModel = "", ttl = 60_000, initiative = first } = {},
  ) =>
    useCases.manageInstances.setActiveAgents(
      localNameOf(initiative),
      {
        roles: agents.map((id) => ({
          id,
          ...(id === noModel ? { problem: `The ${id} has no model` } : {}),
        })),
        instances,
      },
      ttl,
    );
  /** Claims as a built-in agent, or as the user's own if there is no name. */
  const claim = async (
    agent?: string,
    initiative = home,
    claimForMs?: number,
  ) => {
    const work = await useCases.claimTasks.claimNext(
      undefined,
      claimForMs,
      undefined,
      agent ? { agent, instance: agent, initiativeId: initiative } : undefined,
    );
    if (!work) return null;
    return {
      ...work,
      ids: work.tasks.map(nameOf),
      finish: (
        result: TaskResultKind = "done",
        index?: number,
        waitsFor?: string,
      ) =>
        useCases.finishTasks.finish({
          taskIds: work.tasks
            .filter((_, i) => index === undefined || i === index)
            .map((t) => t.id),
          claimId: work.claimId,
          result,
          summary: "Because",
          ...(waitsFor
            ? { waitsFor: { collection: "questions", id: waitsFor } }
            : {}),
        }),
    };
  };
  const send = (...tasks: readonly (Partial<NewTask> & object)[]) =>
    useCases.sendSignal.send({
      tasks: tasks.map((task, i) => ({
        action: "comment",
        phase: "plan",
        message: `m${i}`,
        ...task,
      })),
    });
  const savePlan = (steps: readonly object[], archivedSteps: object[] = []) =>
    useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: steps.map((s) => ({
        title: `Step ${(s as { id: string }).id}`,
        ...s,
      })),
      archivedSteps,
    });
  const api = (method: string, path: string, body: object = {}) =>
    app.request(`/api/initiatives/a/${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const plan = (method: string, path: string, body?: object) =>
    api(method, `playbooks/hyperagentic/${path}`, body);
  const execute = async (...stepIds: string[]) => {
    const res = await plan(
      "POST",
      "plan/execute",
      stepIds.length ? { stepIds } : {},
    );
    return (await res.json()) as {
      error?: string;
      signal?: { id: string };
      missing?: { stepId: string; needs: string }[];
    };
  };
  const steps = async () => {
    const data = (await useCases.readContent.getRecord("plan", "default"))
      ?.data as unknown as ExecutablePlan;
    return Object.fromEntries(
      data.steps.map((s) => [s.id, `${s.status}: ${s.note ?? ""}`]),
    );
  };
  const holdups = async () =>
    Object.values(
      (await useCases.readSnapshot.getSnapshot()).taskHoldups ?? {},
    );
  return {
    dir,
    useCases,
    open,
    home,
    activate,
    claim,
    send,
    savePlan,
    api,
    plan,
    execute,
    steps,
    holdups,
  };
}

const chain = [
  { id: "a", role: "hyperagentic.implementer" },
  { id: "b", role: "hyperagentic.implementer", dependsOn: ["a"] },
  { id: "c", role: "hyperagentic.reviewer", dependsOn: ["b"] },
];

/** What the tests know a task by. */
const nameOf = ({ origin, message }: NewTask) =>
  origin && origin.kind !== "comment" ? origin.id : message;

describe("which agent gets a task", () => {
  test("follows the rules for Auto, and a choice wins", async () => {
    const { activate, claim, send } = await setup();
    await activate();
    for (const [action, agent] of [
      ["comment", "hyperagentic.editor"],
      ["reconcile", "hyperagentic.editor"],
      ["update-page", "hyperagentic.editor"],
      ["check-measures", "hyperagentic.editor"],
      ["apply-decision", "hyperagentic.editor"],
      ["record-choice", "hyperagentic.editor"],
      ["self-dev-edit", "hyperagentic.implementer"],
      ["grill", "hyperagentic.architect"],
      ["answer-question", "hyperagentic.architect"],
      ["fetch-source", "hyperagentic.researcher"],
      ["chat", "assistant"],
    ] as const) {
      await send({ action });
      for (const other of ALL.filter((id) => id !== agent)) {
        expect(await claim(other)).toBeNull();
      }
      expect(await claim()).toBeNull();
      await (await claim(agent))?.finish();
    }
    await send({ action: "comment", chosenAgent: "hyperagentic.architect" });
    expect(await claim("hyperagentic.editor")).toBeNull();
    expect(await claim("hyperagentic.architect")).not.toBeNull();
  });

  test("an answer goes back to an agent of the user, if that one asked", async () => {
    const { activate, claim, open, plan, useCases } = await setup();
    await activate();
    const ask = (id: string, by = useCases) =>
      by.saveRecord.upsertRecord(
        "questions",
        { title: id, askedIn: "browser" },
        id,
      );
    const answer = async (id: string) =>
      expect(
        (await plan("POST", `questions/${id}/answer`, { freeText: "Yes" }))
          .status,
      ).toBe(200);

    await ask("from-outside", open("cli"));
    await useCases.contentChanges.asAgent(() => ask("from-inside"));
    // Saving it again does not change who asked.
    await useCases.contentChanges.asAgent(() => ask("from-outside"));
    await answer("from-outside");
    expect(await claim("hyperagentic.architect")).toBeNull();
    const own = await claim();
    expect(own?.tasks[0]?.target?.id).toBe("from-outside");
    await own?.finish();

    await answer("from-inside");
    expect(await claim()).toBeNull();
    const architect = await claim("hyperagentic.architect");
    expect(architect?.tasks[0]?.target?.id).toBe("from-inside");
  });

  test("an answer that only selects an option goes to a cheaper agent", async () => {
    const { activate, claim, plan, useCases } = await setup();
    await activate();
    const answer = async (id: string, body: object) => {
      await useCases.contentChanges.asAgent(() =>
        useCases.saveRecord.upsertRecord(
          "questions",
          { title: id, options: [{ id: "yes", label: "Yes" }] },
          id,
        ),
      );
      await plan("POST", `questions/${id}/answer`, {
        selectedOptionIds: ["yes"],
        ...body,
      });
    };
    await answer("simple", {});
    expect(await claim("hyperagentic.architect")).toBeNull();
    await (await claim("hyperagentic.editor"))?.finish();
    await answer("with-words", { freeText: "But only at night" });
    expect(await claim("hyperagentic.editor")).toBeNull();
    expect(await claim("hyperagentic.architect")).not.toBeNull();
  });

  test("a built-in agent gets the answer for another one if the user chose it", async () => {
    const { activate, claim, send } = await setup();
    await activate();
    await send({
      action: "answer-question",
      forExternalAgent: true,
      chosenAgent: "hyperagentic.editor",
    });
    expect(await claim()).toBeNull();
    expect(await claim("hyperagentic.editor")).not.toBeNull();
  });

  test("code can choose a role by its short name", async () => {
    const { activate, claim, send } = await setup();
    await activate();
    await send({ message: "short", chosenAgent: "architect" });
    expect(await claim("hyperagentic.editor")).toBeNull();
    const work = await claim("hyperagentic.architect");
    expect(work?.tasks[0]?.chosenAgent).toBe("hyperagentic.architect");
  });

  test("two agents share a signal, and each gets its own tasks", async () => {
    const { activate, claim, send, useCases } = await setup();
    await activate();
    const target = { kind: "page", id: "goals" };
    await send(
      { message: "one", target },
      { message: "two", action: "grill" },
      { message: "three", target },
    );
    const editor = await claim("hyperagentic.editor");
    const architect = await claim("hyperagentic.architect");
    expect(editor?.ids).toEqual(["one", "three"]);
    expect(architect?.ids).toEqual(["two"]);
    expect(editor?.claimId).not.toBe(architect?.claimId);
    expect(await claim("hyperagentic.editor")).toBeNull();
    await editor?.finish();
    await architect?.finish();
    expect((await useCases.readSnapshot.getSnapshot()).signals[0]?.status).toBe(
      "done",
    );
  });

  test("without a controller, the external agent gets everything", async () => {
    const { claim, savePlan, execute, send } = await setup();
    await savePlan(chain);
    await execute();
    const work = await claim();
    expect(work?.ids).toEqual(["a", "b", "c"]);
    expect(work?.tasks.map((i) => i.dependsOn)).toEqual([
      undefined,
      ["a"],
      ["b"],
    ]);
    // It holds the whole plan, so a failure does not take the other steps from it.
    await work?.finish("failed", 0);
    await work?.finish("done", 1);
    await work?.finish("done", 2);
    await send({ action: "grill" });
    expect(await claim()).not.toBeNull();
  });

  test("the external agent gets what is left while a controller runs", async () => {
    const { activate, claim, savePlan, execute, send, open, useCases } =
      await setup();
    await activate(["hyperagentic.editor"]);
    await savePlan([
      { id: "a" },
      { id: "b", role: "hyperagentic.implementer" },
    ]);
    await execute();
    await send({ message: "for the editor" });
    const own = await claim();
    expect(own?.ids).toEqual(["a", "b"]);
    await own?.finish();
    expect(await claim()).toBeNull();

    // The web app restarts, and the entry it saved is still valid.
    const restarted = open();
    expect(await restarted.claimTasks.claimNext()).toBeNull();
    const { initiative } = await useCases.readSnapshot.getSnapshot();
    await restarted.manageInstances.setActiveAgents(
      localNameOf(initiative),
      null,
    );
    expect((await claim())?.ids).toEqual(["for the editor"]);
  });

  test("an entry that is not renewed ends", async () => {
    const { activate, claim, send } = await setup();
    await activate(ALL, { ttl: -1 });
    await send({});
    expect(await claim()).not.toBeNull();
  });

  test("a task waits for an agent without a model", async () => {
    const { activate, claim, send, holdups } = await setup();
    await activate(ALL, { noModel: "hyperagentic.editor" });
    await send({});
    expect(await claim("hyperagentic.editor")).toBeNull();
    expect(await claim()).toBeNull();
    expect(await holdups()).toEqual(["The hyperagentic.editor has no model"]);
    await activate();
    expect(await holdups()).toEqual([]);
    expect(await claim("hyperagentic.editor")).not.toBeNull();
  });
});

describe("agents that the user runs", () => {
  /** An agent with a listener that says who it is. */
  const setupOwn = async () => {
    const all = await setup();
    const { useCases, home, dir } = all;
    const sam = await actorOfSam(dir, "browser");
    const listen = (
      id: string,
      can?: readonly string[],
      ttl?: number,
      target?: "workspace" | "self-dev",
      initiativeId = home,
    ) =>
      useCases.manageExternalAgents.announceExternalAgent(
        {
          id,
          initiativeId,
          name: id.toUpperCase(),
          owner: sam,
          ...(can ? { roles: can } : {}),
          ...(target ? { target } : {}),
        },
        ttl,
      );
    const claimAs = async (
      id: string,
      can?: readonly string[],
      claimForMs?: number,
      initiativeId = home,
    ) => {
      const work = await useCases.claimTasks.claimNext(
        undefined,
        claimForMs,
        undefined,
        {
          external: true,
          initiativeId,
          agent: id,
          actor: sam,
          ...(can ? { roles: can } : {}),
        },
      );
      if (!work) return null;
      return {
        ids: work.tasks.map(nameOf),
        finish: (options: { waitsFor?: string } = {}) =>
          useCases.finishTasks.finish({
            taskIds: work.tasks.map((t) => t.id),
            claimId: work.claimId,
            result: options.waitsFor ? "waiting" : "done",
            summary: "Because",
            ...(options.waitsFor
              ? { waitsFor: { collection: "questions", id: options.waitsFor } }
              : {}),
          }),
      };
    };
    const statusOf = async (id: string) =>
      (await useCases.manageExternalAgents.listExternalAgents()).find(
        (a) => a.id === id,
      )?.status;
    return { ...all, sam, listen, claimAs, statusOf };
  };

  test("only the one that you chose gets a task, also while built-in agents run", async () => {
    const { activate, claim, claimAs, listen, send, holdups } =
      await setupOwn();
    await activate();
    await listen("claude");
    await listen("other");
    await send({ message: "for claude", chosenAgent: "claude" });
    expect(await claim("hyperagentic.editor")).toBeNull();
    expect(await claimAs("other")).toBeNull();
    expect(await holdups()).toEqual([]);
    await (await claimAs("claude"))?.finish();
    await send({ message: "auto" });
    expect(await claimAs("claude")).toBeNull();
    expect((await claim("hyperagentic.editor"))?.ids).toEqual(["auto"]);
  });

  test("another choice ends a claim that ran out, but only on that task", async () => {
    const { useCases, claimAs, listen, send } = await setupOwn();
    await listen("first");
    await listen("other");
    const signal = await send(
      { message: "a", chosenAgent: "first" },
      { message: "b", chosenAgent: "first" },
    );
    expect((await claimAs("first", undefined, 20))?.ids).toEqual(["a", "b"]);
    const { signals } = await useCases.readSnapshot.getSnapshot();
    const [a, b] = signals.find((s) => s.id === signal.id)?.tasks ?? [];
    await Bun.sleep(40);
    await useCases.sendSignal.chooseTaskAgent(signal.id, a?.id ?? "", "other");
    const claimId = b?.claimId ?? "";
    // "other" has not taken it yet.
    await useCases.claimTasks.renew(signal.id, claimId);
    const done = { claimId, result: "done", summary: "Late" } as const;
    await expect(
      useCases.finishTasks.finish({ ...done, taskIds: [a?.id ?? ""] }),
    ).rejects.toThrow("does not hold task");
    await useCases.finishTasks.finish({ ...done, taskIds: [b?.id ?? ""] });
    expect((await claimAs("other"))?.ids).toEqual(["a"]);
  });

  test("a task waits for an agent that is not there, until you choose another", async () => {
    const { activate, claimAs, listen, send, useCases, holdups } =
      await setupOwn();
    await listen("claude", undefined, -1);
    await listen("other");
    const signal = await send({ chosenAgent: "claude" });
    const waits = ["Waits for CLAUDE, which is not listening"];
    expect(await holdups()).toEqual(waits);
    await activate();
    expect(await holdups()).toEqual(waits);
    expect(await claimAs("other")).toBeNull();

    const task = signal.tasks[0]?.id ?? "";
    await useCases.sendSignal.chooseTaskAgent(signal.id, task, "other");
    expect(await holdups()).toEqual([]);
    expect(await claimAs("other")).not.toBeNull();
    await expect(
      useCases.sendSignal.chooseTaskAgent(signal.id, task, ""),
    ).rejects.toThrow("already started");
  });

  test("a task also waits for a built-in agent that you chose and that does not run", async () => {
    const { activate, claim, claimAs, listen, send, holdups } =
      await setupOwn();
    await listen("claude");
    await send({ chosenAgent: "hyperagentic.architect" });
    expect(await claimAs("claude")).toBeNull();
    expect(await holdups()).toEqual([
      "Waits for the Architect, which does not run",
    ]);
    await activate();
    expect(await claim("hyperagentic.architect")).not.toBeNull();
  });

  test("Auto gives an agent only the work of its roles", async () => {
    const { claimAs, listen, savePlan, execute, send, holdups } =
      await setupOwn();
    await savePlan([
      { id: "a", role: "hyperagentic.implementer" },
      { id: "b", role: "hyperagentic.reviewer" },
    ]);
    await execute();
    await listen("critic", ["hyperagentic.reviewer"]);
    expect(await holdups()).toEqual([
      "No agent with the role hyperagentic.implementer is there",
    ]);
    const work = await claimAs("critic", ["hyperagentic.reviewer"]);
    expect(work?.ids).toEqual(["b"]);
    await work?.finish();
    await send({ message: "a comment" });
    expect(await claimAs("critic", ["hyperagentic.reviewer"])).toBeNull();
    // It chose itself what it lists, so your choice counts more.
    await send({ message: "chosen", chosenAgent: "critic" });
    expect((await claimAs("critic", ["hyperagentic.reviewer"]))?.ids).toEqual([
      "chosen",
    ]);
  });

  test("a missing role clears when you choose an agent or give an agent the role", async () => {
    const { claimAs, listen, send, useCases } = await setupOwn();
    await listen("claude", ["hyperagentic.engineer"]);
    const chosen = await send({
      action: "comment",
      message: "Choose an agent",
    });
    const [chosenTask] = chosen.tasks;
    if (!chosenTask) throw new Error("Missing comment task");
    expect(
      (await useCases.readSnapshot.getSnapshot()).taskMissingRoles,
    ).toEqual({
      [chosenTask.id]: "hyperagentic.editor",
    });
    expect(await claimAs("claude", ["hyperagentic.engineer"])).toBeNull();
    await useCases.sendSignal.chooseTaskAgent(
      chosen.id,
      chosenTask.id,
      "claude",
    );
    expect(
      (await useCases.readSnapshot.getSnapshot()).taskMissingRoles,
    ).toBeUndefined();
    const first = await claimAs("claude", ["hyperagentic.engineer"]);
    expect(first?.ids).toEqual(["Choose an agent"]);
    await first?.finish();

    const reassigned = await send({
      action: "comment",
      message: "Give the role",
    });
    const [reassignedTask] = reassigned.tasks;
    if (!reassignedTask) throw new Error("Missing comment task");
    expect(
      (await useCases.readSnapshot.getSnapshot()).taskMissingRoles,
    ).toEqual({
      [reassignedTask.id]: "hyperagentic.editor",
    });
    await useCases.manageExternalAgents.changeExternalAgent("claude", {
      name: "CLAUDE",
      roles: ["hyperagentic.editor"],
    });
    const listener = await listen("claude", ["hyperagentic.engineer"]);
    expect(listener.roles).toEqual(["hyperagentic.editor"]);
    expect(
      (await useCases.readSnapshot.getSnapshot()).taskMissingRoles,
    ).toBeUndefined();
    expect((await claimAs("claude", listener.roles))?.ids).toEqual([
      "Give the role",
    ]);
  });

  test("agents share a plan, and a step waits for the one before it", async () => {
    const { claimAs, listen, savePlan, plan, holdups } = await setupOwn();
    await savePlan(chain);
    await listen("claude");
    await listen("other");
    await plan("POST", "plan/execute", { agents: { b: "other" } });
    const first = await claimAs("claude");
    expect(first?.ids).toEqual(["a"]);
    expect(await claimAs("other")).toBeNull();
    expect(await holdups()).toEqual(['After "Step a"', 'After "Step b"']);
    await first?.finish();
    const second = await claimAs("other");
    expect(second?.ids).toEqual(["b", "c"]);
  });

  test("one agent gets a whole plan if it can do all of it", async () => {
    const { claimAs, listen, savePlan, execute } = await setupOwn();
    await savePlan(chain);
    await listen("claude");
    await execute();
    expect((await claimAs("claude"))?.ids).toEqual(["a", "b", "c"]);
  });

  test("two agents do not change the project at the same time", async () => {
    const { claimAs, listen, send, statusOf, holdups } = await setupOwn();
    await listen("claude");
    await listen("other");
    await listen("critic", ["hyperagentic.reviewer"]);
    await send({ message: "one", chosenAgent: "claude" });
    const one = await claimAs("claude");
    expect(await statusOf("claude")).toBe("working");
    await send({ message: "two", chosenAgent: "other" });
    expect(await claimAs("other")).toBeNull();
    expect(await holdups()).toEqual(['Project files are in use by "one"']);
    // A reviewer changes no files, so it does not have to wait.
    await send({ message: "three", chosenAgent: "critic" });
    expect((await claimAs("critic", ["hyperagentic.reviewer"]))?.ids).toEqual([
      "three",
    ]);
    await one?.finish();
    expect((await claimAs("other"))?.ids).toEqual(["two"]);
  });

  test("a reply and an answer go back to the agent that had them", async () => {
    const { activate, claim, claimAs, listen, useCases, plan } =
      await setupOwn();
    await activate();
    await listen("claude");
    const { id } = await useCases.comments.addComment({
      phase: "plan",
      target: { kind: "page", id: "goals" },
      body: "First",
      author: "human",
      agent: "claude",
    });
    await useCases.comments.sendQueuedComments();
    await useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which?" },
      "which",
    );
    await (await claimAs("claude"))?.finish({ waitsFor: "which" });
    await plan("POST", "questions/which/answer", { freeText: "This" });
    expect(await claim("hyperagentic.editor")).toBeNull();
    await (await claimAs("claude"))?.finish();

    await useCases.comments.replyToComment(id, { body: "Second" });
    await useCases.comments.sendQueuedComments();
    expect(await claim("hyperagentic.editor")).toBeNull();
    expect(await claimAs("claude")).not.toBeNull();
  });

  test("the instance that asked gets the answer, also if another agent had the thread", async () => {
    const { activate, claim, claimAs, listen, useCases, plan } =
      await setupOwn();
    await activate();
    await listen("claude");
    const { id } = await useCases.comments.addComment({
      phase: "plan",
      target: { kind: "page", id: "goals" },
      body: "First",
      author: "human",
      agent: "claude",
    });
    await useCases.comments.sendQueuedComments();
    await (await claimAs("claude"))?.finish();
    await listen("claude", undefined, -1);
    await useCases.comments.replyToComment(id, { body: "Second" });
    await useCases.comments.sendQueuedComments();
    await useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which?" },
      "which",
    );
    await (await claim("hyperagentic.editor"))?.finish(
      "waiting",
      undefined,
      "which",
    );
    await listen("claude");
    await plan("POST", "questions/which/answer", { freeText: "This" });

    const signal = (await useCases.readSnapshot.getSnapshot()).signals.at(-1);
    await expect(
      useCases.sendSignal.chooseTaskAgent(
        signal?.id ?? "",
        signal?.tasks?.[0]?.id ?? "",
        "claude",
      ),
    ).rejects.toThrow("The agent that asked");
    expect(await claimAs("claude")).toBeNull();
    expect(await claim("hyperagentic.editor")).not.toBeNull();
  });

  test("you can choose another agent if the one you chose dies", async () => {
    const { claimAs, listen, send, useCases, holdups } = await setupOwn();
    const signal = await send({ chosenAgent: "claude" });
    expect(await claimAs("claude", undefined, -1)).not.toBeNull();
    await listen("other");
    expect(await holdups()).toEqual([
      "Waits for claude, which is not listening",
    ]);
    const task = signal.tasks[0]?.id ?? "";
    await useCases.sendSignal.chooseTaskAgent(signal.id, task, "other");
    expect(await claimAs("other")).not.toBeNull();
  });

  test("a listener for Self-Dev does not count for other signals", async () => {
    const { listen, send, holdups } = await setupOwn();
    await listen("claude", undefined, undefined, "self-dev");
    await send({ chosenAgent: "claude" });
    expect(await holdups()).toEqual([
      "Waits for CLAUDE, which is not listening for this kind of signal",
    ]);
  });

  test("the user can change its name and roles", async () => {
    const {
      sam,
      api,
      claimAs,
      listen,
      savePlan,
      execute,
      send,
      useCases,
      holdups,
    } = await setupOwn();
    await listen("critic", ["hyperagentic.reviewer"]);
    await savePlan([{ id: "a", role: "hyperagentic.implementer" }]);
    await execute();
    expect(await claimAs("critic", ["hyperagentic.reviewer"])).toBeNull();
    const change = (name: string, roles: readonly string[]) =>
      api("PATCH", "external-agents/critic", { name, roles });
    expect((await change("Maker", ["hyperagentic.implementer"])).status).toBe(
      200,
    );
    // Its listener still runs with the old command, and says the same as before.
    const agent = async () =>
      (await useCases.readSnapshot.getSnapshot()).agents?.external?.[0];
    await listen("critic", ["hyperagentic.reviewer"]);
    expect(await agent()).toMatchObject({
      id: "critic",
      name: "Maker",
      roles: ["hyperagentic.implementer"],
    });
    const work = await claimAs("critic", ["hyperagentic.reviewer"]);
    expect(work?.ids).toEqual(["a"]);
    await work?.finish();

    // The next command has the change, and an old one still does not undo it.
    const [home] = (
      await useCases.manageExternalAgents.listExternalAgents()
    ).map((a) => a.initiativeId);
    const say = (name: string, roles: readonly string[]) =>
      useCases.manageExternalAgents.announceExternalAgent({
        id: "critic",
        initiativeId: home ?? "",
        name,
        owner: sam,
        roles,
      });
    expect((await say("Maker", ["hyperagentic.implementer"])).name).toBe(
      "Maker",
    );
    expect((await say("CRITIC", ["hyperagentic.reviewer"])).name).toBe("Maker");
    // Somebody connected it again with something else.
    expect(await say("Writer", ["hyperagentic.editor"])).toMatchObject({
      name: "Writer",
      roles: ["hyperagentic.editor"],
    });

    expect((await change("Editor", [])).status).toBeGreaterThanOrEqual(400);
    expect((await change(" ", [])).status).toBeGreaterThanOrEqual(400);
    expect((await change("Critic", ["fly"])).status).toBeGreaterThanOrEqual(
      400,
    );
    await change("Critic", []);
    expect((await agent())?.roles).toBeUndefined();
    await listen("critic", ["hyperagentic.editor"], -1);
    await send({ chosenAgent: "critic" });
    expect(await holdups()).toEqual([
      "Waits for CRITIC, which is not listening",
    ]);
  });

  test("it only works for the initiative that it listens for", async () => {
    const { claimAs, home, listen, send, useCases, holdups } = await setupOwn();
    const other = await useCases.manageInitiatives.createInitiative({
      title: "B",
    });
    await useCases.manageInitiatives.openInitiative(home);
    await listen("claude", undefined, undefined, undefined, other.id);
    await send({ chosenAgent: "claude" });
    expect(await holdups()).toEqual([
      "Waits for claude, which is not listening",
    ]);
    expect(await claimAs("claude", undefined, undefined, other.id)).toBeNull();
    expect(
      (await useCases.readSnapshot.getSnapshot()).agents?.external,
    ).toEqual([]);
    await listen("claude");
    expect(await claimAs("claude")).not.toBeNull();
    const states = await useCases.manageExternalAgents.listExternalAgents();
    expect(states.map((a) => [a.initiativeId, a.status])).toEqual([
      [other.id, "listening"],
      [home, "working"],
    ]);
    await expect(
      listen("claude", undefined, undefined, undefined, "nowhere"),
    ).rejects.toThrow("not found");

    // An agent can finish its work if the initiative is deleted in the meantime.
    const claimId = (await useCases.readSnapshot.getSnapshot()).signals[0]
      ?.tasks?.[0]?.claimId;
    await useCases.manageInitiatives.deleteInitiative(home);
    await useCases.manageExternalAgents.stayForNext(claimId ?? "");
    expect(
      (await useCases.manageExternalAgents.listExternalAgents()).map(
        (a) => a.initiativeId,
      ),
    ).toEqual([other.id]);
  });

  test("finishing a signal leaves the work of others alone", async () => {
    const { claimAs, listen, send, useCases } = await setupOwn();
    await listen("claude");
    await listen("other", ["hyperagentic.reviewer"]);
    const signal = await send(
      { message: "one", chosenAgent: "claude" },
      { message: "two", chosenAgent: "other" },
    );
    await claimAs("claude");
    await useCases.finishTasks.finishSignal(signal.id, "Done");
    const statuses = async () =>
      (await useCases.readSnapshot.getSnapshot()).signals[0]?.tasks?.map(
        (t) => t.status,
      );
    expect(await statuses()).toEqual(["done", "ready"]);
    expect((await claimAs("other", ["hyperagentic.reviewer"]))?.ids).toEqual([
      "two",
    ]);
  });

  test("says who it is, and can be removed when it is gone", async () => {
    const { listen, useCases, statusOf, api } = await setupOwn();
    await expect(listen("Claude Code")).rejects.toThrow("Invalid agent");
    await expect(listen("hyperagentic.editor")).rejects.toThrow(
      "is a role in Atelier",
    );
    await expect(listen("claude", ["dance"])).rejects.toThrow(
      /Unknown role "dance". Known: .*reviewer/,
    );
    await listen("claude");
    expect(await statusOf("claude")).toBe("listening");
    await expect(
      useCases.manageExternalAgents.forgetExternalAgent("claude"),
    ).rejects.toThrow("still there");
    await listen("claude", undefined, -1);
    expect(await statusOf("claude")).toBe("away");
    const res = await api("DELETE", "external-agents/claude");
    expect(res.status).toBe(200);
    expect(await useCases.manageExternalAgents.listExternalAgents()).toEqual(
      [],
    );
  });
});

describe("the order of steps", () => {
  test("a step starts when the ones before it are done", async () => {
    const { activate, claim, savePlan, execute, holdups } = await setup();
    await activate();
    await savePlan(
      [{ ...chain[0], dependsOn: ["old"] }, chain[1] as object],
      [{ id: "old", title: "Old", status: "done" }],
    );
    await execute();
    const a = await claim("hyperagentic.implementer");
    expect(a?.ids).toEqual(["a"]);
    expect(await claim("hyperagentic.implementer")).toBeNull();
    expect(await holdups()).toEqual(['After "Step a"']);
    await a?.finish();
    expect((await claim("hyperagentic.implementer"))?.ids).toEqual(["b"]);
  });

  test("a failed step skips the whole chain after it", async () => {
    const { activate, claim, savePlan, execute, steps } = await setup();
    await activate();
    await savePlan(chain);
    await execute();
    await (await claim("hyperagentic.implementer"))?.finish("failed");
    const reason = 'This needs "Step a" first, which was not done.';
    expect(await steps()).toEqual({
      a: "blocked: Because",
      b: `pending: ${reason}`,
      c: `pending: ${reason}`,
    });
    // Nothing is sent that could never start.
    const again = await execute();
    expect(again.error).toBe(
      '"Step b" needs "Step a" first, which is not done.',
    );
    expect(again.missing?.map((m) => m.stepId)).toEqual(["b", "c"]);

    // Trying it again can take the skipped steps along.
    expect((await execute("a", "b", "c")).missing).toEqual([]);
    await (await claim("hyperagentic.implementer"))?.finish();
    await (await claim("hyperagentic.implementer"))?.finish();
    await (await claim("hyperagentic.reviewer"))?.finish();
    expect(Object.values(await steps())).toEqual(
      Array(3).fill("done: Because"),
    );
  });

  test("steps on hold, removed, or cancelled skip what comes after", async () => {
    const { activate, savePlan, execute, steps, plan, api, useCases } =
      await setup();
    await activate();
    await savePlan(chain);
    await execute();
    await plan("PATCH", "plan/steps/a", { status: "on-hold" });
    expect((await steps()).c).toContain("needs");
    expect(await useCases.readSignals.unfinishedOrigins("plan-step")).toEqual(
      [],
    );

    await plan("PATCH", "plan/steps/a", { status: "pending" });
    const { signal } = await execute();
    const first = `${signal?.id}.1`;
    await api("POST", `signals/${signal?.id}/cancel`, { taskId: first });
    expect(await useCases.readSignals.unfinishedOrigins("plan-step")).toEqual(
      [],
    );

    await execute();
    await savePlan(chain.slice(1));
    expect(await useCases.readSignals.unfinishedOrigins("plan-step")).toEqual(
      [],
    );
  });

  test("a waiting step keeps the ones after it waiting", async () => {
    const { activate, claim, savePlan, execute, useCases } = await setup();
    await activate();
    await useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which?" },
      "q",
    );
    await savePlan(chain);
    await execute();
    await (await claim("hyperagentic.implementer"))?.finish(
      "waiting",
      undefined,
      "q",
    );
    expect(await useCases.readSignals.unfinishedOrigins("plan-step")).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(await claim("hyperagentic.implementer")).toBeNull();
  });

  test("a step can be sent while the one before it runs", async () => {
    const { activate, claim, savePlan, execute } = await setup();
    await activate();
    await savePlan(chain);
    await execute("a");
    const a = await claim("hyperagentic.implementer");
    expect((await execute("b")).error).toBeUndefined();
    expect(await claim("hyperagentic.implementer")).toBeNull();
    await a?.finish();
    expect((await claim("hyperagentic.implementer"))?.ids).toEqual(["b"]);
  });

  test("no step is stuck if the external agent disappears with a plan", async () => {
    const { claim, savePlan, execute, steps, useCases, plan } = await setup();
    await savePlan(chain);
    await execute();
    const lost = await claim(undefined, undefined, 1);
    await Bun.sleep(5);
    // It reports back late, so it is still there and keeps the rest.
    const late = [lost?.signal.id ?? "", lost?.claimId ?? ""] as const;
    await useCases.claimTasks.renew(...late);
    await lost?.finish("failed", 0);
    expect((await steps()).b).toBe("pending: ");
    await useCases.claimTasks.release(lost?.signal.id ?? "", lost?.claimId);
    expect(await claim()).toBeNull();
    expect((await steps()).b).toContain("needs");
    expect(await useCases.readSignals.unfinishedOrigins("plan-step")).toEqual(
      [],
    );

    // The same if its claim expires.
    await execute("a", "b", "c");
    await claim(undefined, undefined, 1);
    await Bun.sleep(5);
    await plan("PATCH", "plan/steps/a", { status: "on-hold" });
    expect(await useCases.readSignals.unfinishedOrigins("plan-step")).toEqual(
      [],
    );
  });
});

describe("project files and pages", () => {
  test("only one claim changes project files, and research continues", async () => {
    const { activate, claim, savePlan, execute, holdups, useCases } =
      await setup();
    await activate();
    await savePlan([
      { id: "a", role: "hyperagentic.implementer" },
      { id: "b", role: "hyperagentic.engineer" },
      { id: "c", role: "hyperagentic.researcher" },
    ]);
    await execute();
    const a = await claim("hyperagentic.implementer");
    expect(await claim("hyperagentic.engineer")).toBeNull();
    const researcher = await claim("hyperagentic.researcher");
    expect(researcher?.ids).toEqual(["c"]);
    expect(await holdups()).toEqual(['Project files are in use by "Step a"']);
    // An agent that needs the files later has to wait as well.
    expect(
      await useCases.holdProjectFiles.setProjectPlace(
        researcher?.claimId ?? "",
        true,
      ),
    ).toContain("Step a");
    await a?.finish();
    expect(
      await useCases.holdProjectFiles.setProjectPlace(
        researcher?.claimId ?? "",
        true,
      ),
    ).toBeNull();
    expect(await claim("hyperagentic.engineer")).toBeNull();
    await useCases.holdProjectFiles.setProjectPlace(
      researcher?.claimId ?? "",
      false,
    );
    expect((await claim("hyperagentic.engineer"))?.ids).toEqual(["b"]);
  });

  test("the place is shared by all initiatives and the external agent", async () => {
    const { activate, claim, savePlan, execute, useCases, send, home } =
      await setup();
    const other = await useCases.manageInitiatives.createInitiative({
      title: "B",
    });
    await useCases.manageInitiatives.openInitiative(home);
    await activate();
    await activate(ALL, { initiative: other });
    await savePlan([{ id: "a", role: "hyperagentic.implementer" }]);
    await execute();
    await useCases.contentChanges.inInitiative(other.id, () =>
      send({ action: "self-dev-edit", message: "elsewhere" }),
    );
    const a = await claim("hyperagentic.implementer");
    expect(a?.ids).toEqual(["a"]);
    expect(await claim("hyperagentic.implementer", other.id)).toBeNull();
    await a?.finish();
    const b = await claim("hyperagentic.implementer", other.id);
    expect(b?.ids).toEqual(["elsewhere"]);
    // A step without a role goes to the external agent, which counts as changing files.
    await savePlan([{ id: "own" }]);
    await execute();
    expect(await claim()).toBeNull();
    await b?.finish();
    expect((await claim())?.ids).toEqual(["own"]);
  });

  test("two agents do not change the same page at once", async () => {
    const { activate, claim, send, holdups } = await setup();
    await activate();
    const target = { kind: "page", id: "goals", label: "Goals" };
    await send({ target });
    await send({ target, action: "grill" });
    await send({ target: { ...target, id: "other" }, action: "grill" });
    const editor = await claim("hyperagentic.editor");
    const architect = await claim("hyperagentic.architect");
    expect(architect?.tasks[0]?.target?.id).toBe("other");
    expect(await holdups()).toEqual([
      'Another agent is changing the same page or record for "Goals"',
    ]);
    await editor?.finish();
    expect((await claim("hyperagentic.architect"))?.tasks[0]?.target?.id).toBe(
      "goals",
    );
  });

  test("two comments about a view do not wait for each other", async () => {
    const { activate, claim, send, holdups } = await setup();
    await activate();
    const target = { kind: "view", id: "agents", label: "Agents" };
    await send({ target });
    await send({ target, action: "grill" });
    expect(await claim("hyperagentic.editor")).not.toBeNull();
    expect(await holdups()).toEqual([]);
    expect(await claim("hyperagentic.architect")).not.toBeNull();
  });

  test("an agent that waits or still stops keeps its place", async () => {
    const { activate, claim, savePlan, execute, useCases, plan, holdups } =
      await setup();
    await activate();
    await useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which?" },
      "q",
    );
    await savePlan([
      { id: "a", role: "hyperagentic.implementer" },
      { id: "b", role: "hyperagentic.engineer" },
    ]);
    await execute();
    const a = await claim("hyperagentic.implementer");
    await a?.finish("waiting", undefined, "q");
    expect(await claim("hyperagentic.engineer")).toBeNull();
    expect((await holdups())[0]).toContain("which waits for your answer");
    // Its instance is gone, so nothing can change the files any more.
    await activate(ALL, { instances: ["hyperagentic.engineer"] });
    const b = await claim("hyperagentic.engineer");
    expect(b?.ids).toEqual(["b"]);

    await plan("PATCH", "plan/steps/b", { status: "on-hold" });
    await savePlan([{ id: "c", role: "hyperagentic.implementer" }]);
    await execute();
    await activate();
    expect(await claim("hyperagentic.implementer")).toBeNull();
    await useCases.manageInstances.freePlaces(b?.tasks.map((t) => t.id) ?? []);
    expect((await claim("hyperagentic.implementer"))?.ids).toEqual(["c"]);
  });
});

test("finish and release without a claim leave built-in agents alone", async () => {
  const { activate, claim, send, useCases } = await setup();
  await activate(["hyperagentic.editor"]);
  const signal = await send(
    { message: "one" },
    { message: "two", action: "grill" },
  );
  const editor = await claim("hyperagentic.editor");
  await useCases.claimTasks.release(signal.id);
  await useCases.finishTasks.finishSignal(signal.id, "Done");
  const tasks = (await useCases.readSnapshot.getSnapshot()).signals[0]?.tasks;
  expect(tasks?.map((t) => t.status)).toEqual(["running", "done"]);
  await editor?.finish();
});

describe("choosing an agent", () => {
  test("a comment keeps the choice until it is sent, and again after", async () => {
    const { activate, claim, api } = await setup();
    await activate();
    const target = { kind: "page", id: "goals" };
    const comment = async (body: string, agent?: string) =>
      (await (
        await api("POST", "comments", {
          phase: "discover",
          target,
          body,
          status: "queued",
          agent,
        })
      ).json()) as { id: string };
    const first = await comment("one", "hyperagentic.architect");
    await comment("two");
    await api("POST", "comments/send");
    const editor = await claim("hyperagentic.editor");
    expect(editor?.ids).toEqual(["two"]);
    // The page is in use, so the architect waits for the editor.
    expect(await claim("hyperagentic.architect")).toBeNull();
    await editor?.finish();
    const architect = await claim("hyperagentic.architect");
    expect(architect?.ids).toEqual(["one"]);
    await architect?.finish("failed");

    // What was left open can go to another agent, or to Auto with an empty choice.
    await api("POST", `comments/${first.id}/send-again`, {
      agent: "assistant",
    });
    await (await claim("assistant"))?.finish("skipped");
    await api("POST", `comments/${first.id}/send-again`, { agent: "" });
    expect((await claim("hyperagentic.editor"))?.ids).toEqual(["one"]);
  });

  test("a step goes to the chosen agent, and the plan does not say so", async () => {
    const { activate, claim, savePlan, plan, useCases } = await setup();
    await activate();
    await savePlan([{ id: "a", role: "hyperagentic.implementer" }]);
    await plan("POST", "plan/execute", {
      agents: { a: "hyperagentic.architect" },
    });
    expect(await claim("hyperagentic.implementer")).toBeNull();
    const work = await claim("hyperagentic.architect");
    expect(work?.ids).toEqual(["a"]);
    await work?.finish();
    const saved = JSON.stringify(
      await useCases.readContent.getRecord("plan", "default"),
    );
    expect(saved).not.toContain("hyperagentic.architect");
    const task = (await useCases.readSnapshot.getSnapshot()).signals[0]
      ?.tasks?.[0];
    expect(task).toMatchObject({
      agent: "hyperagentic.architect",
      status: "done",
    });
  });

  test("Accept only saves, and Accept and apply reserves the decision for the editor", async () => {
    const { activate, claim, plan, send, useCases } = await setup();
    await activate();
    const propose = async (id: string) =>
      (
        await useCases.saveRecord.upsertRecord(
          "decisions",
          { title: `Use ${id}`, verdict: "Yes", rationale: "", kind: "cheap" },
          id,
        )
      ).revision;
    await plan("POST", "decisions/d1/accept", {
      revision: await propose("d1"),
    });
    expect((await useCases.readSnapshot.getSnapshot()).signals).toEqual([]);
    const res = await plan("POST", "decisions/d2/accept", {
      revision: await propose("d2"),
      apply: true,
    });
    expect(res.status).toBe(200);
    expect((await useCases.readSnapshot.getSnapshot()).signals).toHaveLength(1);
    const work = await claim("hyperagentic.editor");
    expect(work?.tasks[0]?.target).toMatchObject({
      kind: "decision",
      id: "d2",
      artifactId: "record:decisions:d2",
    });
    expect(
      (await useCases.readContent.getRecord("decisions", "d2"))?.data.status,
    ).toBe("accepted");
    // An outdated decision is not accepted, so nothing is sent either.
    await plan("POST", "decisions/d2/accept", { revision: "old", apply: true });
    expect((await useCases.readSnapshot.getSnapshot()).signals).toHaveLength(1);
    await send({
      message: "Clarify the decision",
      chosenAgent: "hyperagentic.architect",
      target: {
        kind: "text-selection",
        id: "clarify",
        artifactId: "record:decisions:d2",
      },
    });
    expect(await claim("hyperagentic.architect")).toBeNull();
    await work?.finish();
    expect((await claim("hyperagentic.architect"))?.ids).toEqual([
      "Clarify the decision",
    ]);
  });
});

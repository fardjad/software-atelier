import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "./application/atelier-service.ts";
import { linkToApp } from "./infrastructure/agents/app-link.ts";
import {
  type ControllerTimes,
  createController,
  type InstanceEvents,
  type StartInstance,
} from "./infrastructure/agents/controller.ts";
import type { AgentsState } from "./infrastructure/agents/model.ts";
import type { InstanceSetup } from "./infrastructure/agents/protocol.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import { FilesystemWorkspaceRepository } from "./infrastructure/persistence/filesystem-workspace-repository.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import type { OperationResult, Signal } from "./model/index.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

const FAST: Partial<ControllerTimes> = {
  leaseMs: 900,
  renewMs: 150,
  marginMs: 300,
  activeMs: 900,
  tickMs: 25,
  interruptMs: 200,
};

async function until<T>(
  what: string,
  check: () => T | Promise<T>,
): Promise<NonNullable<T>> {
  const end = Date.now() + 5000;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
    await Bun.sleep(10);
  }
}

/** Stands in for the process of an agent. The test decides what it does. */
class FakeInstance {
  readonly told: { readonly name: string; readonly data: unknown }[] = [];
  frozen = false;
  stopped = false;
  /** Whether it stops as soon as it is asked to. */
  obedient = true;

  constructor(
    readonly setup: InstanceSetup,
    readonly events: InstanceEvents,
  ) {}

  prompt(): string | undefined {
    const task = this.told.findLast((t) => t.name === "task");
    return (task?.data as { readonly prompt: string } | undefined)?.prompt;
  }
  taskIds(): string[] {
    return [...(this.prompt() ?? "").matchAll(/^## Task (\S+):/gm)].map(
      (m) => m[1] as string,
    );
  }
  has(name: string): boolean {
    return this.told.some((t) => t.name === name);
  }
  call(name: string, input: unknown): Promise<unknown> {
    return this.events.answer(name, input);
  }
  finish(result: string, summary: string, taskIds = this.taskIds()) {
    return this.call("finish", { taskIds, result, summary });
  }
  settle(text = "", error?: string): void {
    this.events.hear("settled", {
      aborted: false,
      text,
      ...(error ? { error } : {}),
    });
  }
}

async function setUp() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-controller-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const open = (origin: "browser" | "cli") => {
    const events = new InMemoryEventBus();
    const service = new AtelierService(
      new FilesystemWorkspaceRepository(dir, BUILTIN_PLAYBOOK_BUNDLES),
      events,
      { playbooks: BUILTIN_PLAYBOOK_BUNDLES, origin },
    );
    return { events, service };
  };
  const { service: user } = open("cli");
  const { id: initiativeId } = await user.ensureInitialized("A");
  for (const agent of ["editor", "implementer", "assistant"]) {
    await user.changeSharedSettings([agent], () => ({ model: "a/model" }));
  }

  let port = 0;
  let close = async () => {};
  const startWeb = async () => {
    const web = await startAtelierServer({
      ...open("browser"),
      workspaceDir: dir,
      port,
      selfDev: false,
    });
    port = web.server.port ?? 0;
    close = web.close;
  };
  await startWeb();
  cleanups.push(() => close());
  const url = () => `http://localhost:${port}`;

  const connect = (times: Partial<ControllerTimes> = {}) => {
    const instances: FakeInstance[] = [];
    const startInstance: StartInstance = (setup, events) => {
      const instance = new FakeInstance(setup, events);
      instances.push(instance);
      setTimeout(() => events.hear("ready", null), 5);
      return {
        tell: (name, data) => {
          instance.told.push({ name, data });
          if (name === "interrupt" && instance.obedient) {
            events.hear("settled", { aborted: true, text: "" });
          }
        },
        freeze: (frozen) => {
          instance.frozen = frozen;
        },
        quit: async () => {
          instance.stopped = true;
        },
      };
    };
    let refused: string | undefined;
    const app = linkToApp({
      url: url(),
      initiativeId,
      controllerId: crypto.randomUUID(),
      hear: (name, data) => controller.hear(name, data),
      onConnection: (connected) => controller.onConnection(connected),
      onRefused: (reason) => {
        refused = reason;
      },
    });
    const controller = createController({
      app,
      startInstance,
      times: { ...FAST, ...times },
    });
    cleanups.push(async () => {
      await controller.stop();
      app.close();
    });
    return {
      instances,
      controller,
      app,
      refused: () => refused,
      instance: (n = 0) => until(`instance ${n}`, () => instances[n]),
      /** The connection breaks and nothing says goodbye, as after a crash. */
      crash: () => app.close(),
    };
  };

  const comment = async (body: string, page = "goals") => {
    const { id } = await user.addComment({
      phase: "discover",
      target: { kind: "page", id: page },
      body,
      author: "human",
      agent: "editor",
    });
    const signal = await user.flushQueuedComments();
    if (!signal) throw new Error("Nothing was sent");
    return { id, signal };
  };
  const taskOf = async ({ signal }: { readonly signal: Signal }) =>
    (await user.getSnapshot()).signals.find((s) => s.id === signal.id)
      ?.tasks?.[0];

  return {
    dir,
    user,
    initiativeId,
    url,
    connect,
    comment,
    taskOf,
    stopWeb: () => close(),
    startWeb,
    /** What a browser tab receives. */
    watch: async () => {
      const ws = new WebSocket(
        `ws://localhost:${port}/api/agents/state?initiative=${initiativeId}`,
      );
      cleanups.push(async () => ws.close());
      let state: AgentsState | undefined;
      ws.onmessage = (event) => {
        state = JSON.parse(String(event.data));
      };
      await until("state", () => state);
      return {
        state: () => state as AgentsState,
        act: (action: object) => ws.send(JSON.stringify(action)),
      };
    },
  };
}

/** Runs the program itself, and collects what it prints. */
function runProgram(args: readonly string[]) {
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "bin.ts"), ...args],
    { stdout: "pipe", stderr: "pipe" },
  );
  cleanups.push(async () => child.kill("SIGKILL"));
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    void (async () => {
      for await (const chunk of stream)
        output += new TextDecoder().decode(chunk);
    })();
  }
  return { child, output: () => output };
}

describe("controller", () => {
  test("gives a comment to its agent, and saves the result", async () => {
    const { connect, comment, taskOf, watch } = await setUp();
    const tab = await watch();
    expect(tab.state().connected).toBe(false);
    const sent = await comment("Shorten the goals");
    const editor = await connect().instance();
    expect(editor.setup.agent.id).toBe("editor");
    await until("task", () => editor.taskIds().length === 1);
    expect(editor.prompt()).toContain("Shorten the goals");
    await until("running", () =>
      tab.state().instances.some((i) => i.status === "working"),
    );
    expect(tab.state().groups.map((g) => g.title)).toEqual([
      "Shorten the goals",
    ]);
    await editor.finish("done", "Shortened");
    editor.settle();
    expect(await taskOf(sent)).toMatchObject({
      status: "done",
      summary: "Shortened",
      agent: "editor",
      instance: "editor-1",
    });
    await until("done", () => tab.state().groups[0]?.status === "done");
    // The instance takes the next task.
    await comment("And the title");
    await until("next", () => editor.prompt()?.includes("And the title"));
  });

  test("refuses a second controller, also while the web app is away", async () => {
    const { user, connect, stopWeb, startWeb, initiativeId, url } =
      await setUp();
    const first = connect({ activeMs: 5000 });
    const owner = async () =>
      (await user.getActiveAgents())[initiativeId]?.controllerId;
    await until("known", owner);
    const second = connect();
    expect(await until("refused", second.refused)).toContain("already runs");
    await stopWeb();
    await startWeb();
    // Whoever is first after a restart must not take over.
    const third = connect();
    expect(await until("refused", third.refused)).toContain("already runs");
    await until("back", () => first.app.connected());

    await first.controller.stop();
    await Bun.sleep(50);
    first.app.close();
    const fourth = connect();
    await until("connected", () => fourth.app.connected());

    const nowhere = linkToApp({
      url: url(),
      initiativeId: `${initiativeId}x`,
      controllerId: "c",
      hear: () => {},
      onConnection: () => {},
      onRefused: (reason) => {
        missing = reason;
      },
    });
    let missing: string | undefined;
    expect(await until("unknown", () => missing)).toContain("no initiative");
    nowhere.close();
  });

  test("keeps working while the web app restarts", async () => {
    const { connect, comment, taskOf, stopWeb, startWeb } = await setUp();
    const sent = await comment("Shorten the goals");
    const { instance } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    await stopWeb();
    // The result arrives although nobody can take it yet.
    const finished = editor.finish("done", "Shortened");
    await Bun.sleep(100);
    await startWeb();
    await finished;
    expect(await taskOf(sent)).toMatchObject({ status: "done" });
  });

  test("pauses before the claim ends, and stops if another agent has the task", async () => {
    const { user, connect, comment, taskOf, stopWeb, startWeb } = await setUp();
    const sent = await comment("Shorten the goals");
    const { instance, instances } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    await Bun.sleep(1200); // Longer than a claim lasts without renewals.
    expect(editor.frozen).toBe(false);

    await stopWeb();
    await until("paused", () => editor.frozen);
    expect(
      Date.parse((await taskOf(sent))?.claimExpiresAt ?? ""),
    ).toBeGreaterThan(Date.now());
    // The claim and the sign of life end, and your own agent takes the task.
    const mine = await until("yours", () => user.claimNextPendingSignal());
    await startWeb();
    await until("interrupted", () => editor.has("interrupt"));
    await Bun.sleep(100);
    expect(await taskOf(sent)).toMatchObject({
      status: "running",
      claimId: mine.claimId,
    });
    expect(instances).toHaveLength(1);
    expect(editor.frozen).toBe(false);
  });

  test("gives its tasks back when it stops, and after a crash only the unfinished ones", async () => {
    const { user, connect, comment, taskOf } = await setUp();
    const sent = await comment("Shorten the goals");
    const first = connect();
    const editor = await first.instance();
    await until("task", () => editor.taskIds().length === 1);
    expect(await user.claimNextPendingSignal()).toBeNull();
    await first.controller.stop();
    expect(editor.stopped).toBe(true);
    expect((await taskOf(sent))?.status).toBe("ready");
    first.app.close();

    const second = connect();
    const again = await second.instance();
    await until("task", () => again.taskIds().length === 1);
    second.crash();
    const mine = await until("after the claim", () =>
      user.claimNextPendingSignal(),
    );
    expect(mine.items.map((i) => i.message)).toEqual(["Shorten the goals"]);
  });

  test("stops a task that you stop or withdraw", async () => {
    const { user, connect, comment, taskOf, watch } = await setUp();
    const tab = await watch();
    const stopped = await comment("Shorten the goals");
    const { instance, instances } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    await until("shown", () => tab.state().instances.length === 1);
    tab.act({ type: "interrupt", instanceId: "editor-1" });
    const closed = await until("closed", async () => {
      const task = await taskOf(stopped);
      return task?.status === "closed" ? task : null;
    });
    expect(closed.summary).toContain("You stopped this");
    // No other instance picks it up, but you can send it again.
    await Bun.sleep(100);
    expect(instances).toHaveLength(1);
    await user.sendCommentAgain(stopped.id);
    await until("again", () => editor.told.filter((t) => t.name === "task")[1]);

    // The place is free only after the process is gone, because it does not listen.
    editor.obedient = false;
    await user.deleteComment(stopped.id);
    await until("interrupted", () => editor.told.at(-1)?.name === "interrupt");
    await comment("Another one about the goals");
    await Bun.sleep(80);
    expect(editor.stopped).toBe(false);
    expect(instances).toHaveLength(1);
    const next = await instance(1);
    expect(editor.stopped).toBe(true);
    await until("next", () => next.prompt()?.includes("Another one"));
  });

  test("reminds an agent once, and then the task fails", async () => {
    const { connect, comment, taskOf } = await setUp();
    const sent = await comment("Shorten the goals");
    const { instance } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    editor.settle("I think it is fine.");
    await until("reminded", () => editor.has("remind"));
    expect((await taskOf(sent))?.status).toBe("running");
    editor.settle("I think it is fine as it is.");
    const failed = await until("failed", async () => {
      const task = await taskOf(sent);
      return task?.status === "failed" ? task : null;
    });
    expect(failed.summary).toBe("I think it is fine as it is.");

    const second = await comment("Another one");
    await until("task", () => editor.prompt()?.includes("Another one"));
    editor.events.onExit("It broke");
    await until("ended", async () =>
      (await taskOf(second))?.summary?.includes("ended unexpectedly"),
    );
  });

  test("an agent never speaks for you", async () => {
    const { user, connect, comment } = await setUp();
    const sent = await comment("Use the new parser");
    const { instance } = connect();
    const editor = await instance();
    await until("task", () => editor.taskIds().length === 1);
    const save = async (collection: string, id: string, data: object) => {
      const { conflicts } = (await editor.call("operation", {
        name: "apply-change-set",
        input: { records: [{ collection, id, data }] },
      })) as OperationResult;
      if (conflicts[0]) throw new Error(conflicts[0].reason);
    };
    const decision = {
      title: "Parser",
      verdict: "Use the new one",
      status: "accepted",
      rationale: "It is faster",
    };
    await expect(
      save("decisions", "d1", { ...decision, approval: { kind: "button" } }),
    ).rejects.toThrow("button in the browser");
    await expect(
      save("decisions", "d1", {
        ...decision,
        approval: { kind: "quote", quote: "Yes" },
      }),
    ).rejects.toThrow("not enough");
    const question = {
      title: "Which parser?",
      context: "There are two.",
      options: [
        { id: "new", label: "The new one" },
        { id: "old", label: "The old one" },
      ],
    };
    await expect(
      save("questions", "q1", {
        ...question,
        status: "answered",
        answer: {
          selectedOptionIds: ["new"],
          freeText: "",
          answeredAt: new Date().toISOString(),
        },
      }),
    ).rejects.toThrow("Only the user can answer");
    await save("questions", "q1", question);
    // Your comment is an approval, because you wrote it.
    await save("decisions", "d1", {
      ...decision,
      approval: { kind: "comment", id: sent.id },
    });
    expect((await user.getRecord("decisions", "d1"))?.data.status).toBe(
      "accepted",
    );
  });

  test("the command connects, reports a refusal, and stops with Ctrl+C", async () => {
    const { user, watch, url, initiativeId } = await setUp();
    const tab = await watch();
    const args = [
      "controller",
      "--initiative",
      initiativeId,
      "--port",
      new URL(url()).port,
    ];
    const first = runProgram(args);
    await until("connected", () => tab.state().connected);
    const second = runProgram(args);
    expect(await second.child.exited).toBe(1);
    expect(second.output()).toContain("already runs");
    first.child.kill("SIGINT");
    expect(await first.child.exited).toBe(0);
    await until("gone", () => !tab.state().connected);
    // Nothing is left that would keep tasks away from your own agent.
    await until(
      "inactive",
      async () => !(await user.getActiveAgents())[initiativeId],
    );
  });
});

import { afterEach } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AtelierService } from "../application/atelier-service.ts";
import { linkToApp } from "../infrastructure/agents/app-link.ts";
import {
  type ControllerTimes,
  createController,
  type InstanceEvents,
  type StartInstance,
} from "../infrastructure/agents/controller.ts";
import { type AgentsState, NO_ACCESS } from "../infrastructure/agents/model.ts";
import type { ModelAccesses } from "../infrastructure/agents/model-access.ts";
import type {
  ControllerSetup,
  InstanceSetup,
} from "../infrastructure/agents/protocol.ts";
import { InMemoryEventBus } from "../infrastructure/events/in-memory-event-bus.ts";
import type { LoadedWorkspaceExtension } from "../infrastructure/extensions/workspace-extensions.ts";
import { FilesystemWorkspaceRepository } from "../infrastructure/persistence/filesystem-workspace-repository.ts";
import { startAtelierServer } from "../infrastructure/web/server.ts";
import type { Signal } from "../model/index.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "../playbooks/index.ts";

/** What a test has to undo. */
export const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

export const FAST: Partial<ControllerTimes> = {
  leaseMs: 900,
  renewMs: 150,
  marginMs: 300,
  activeMs: 900,
  tickMs: 25,
  interruptMs: 200,
};

export async function until<T>(
  what: string,
  check: () => T | Promise<T>,
): Promise<NonNullable<T>> {
  // Less than the limit of a test, so that the message is seen.
  const end = Date.now() + 4000;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Never happened: ${what}`);
    await Bun.sleep(10);
  }
}

/** Access to every model, without a service. */
const freeAccess = (): ModelAccesses => ({
  open: async () => {},
  save: async () => {},
  dropOwn: async () => {},
  check: async () => {},
  keyFor: async () => ({ address: "http://localhost", key: "k" }),
  reject: async () => false,
  modelsFor: () => null,
  problem: () => undefined,
  state: () => ({
    sharedAccess: { ...NO_ACCESS, status: "works" },
    ownAccess: {},
    keyExtensions: [],
    models: [],
  }),
});

/** Stands in for the process of an agent. The test decides what it does. */
export class FakeInstance {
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

/** A web app with one initiative, and controllers whose instances the test plays. */
export async function setUpAgents(
  options: { readonly extensions?: readonly LoadedWorkspaceExtension[] } = {},
) {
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
      ...(options.extensions ? { extensions: options.extensions } : {}),
    });
    port = web.server.port ?? 0;
    close = web.close;
  };
  await startWeb();
  cleanups.push(() => close());
  const url = () => `http://localhost:${port}`;

  const connect = (
    times: Partial<ControllerTimes> = {},
    access: (
      setup: ControllerSetup,
      changed: () => void,
    ) => ModelAccesses = freeAccess,
  ) => {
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
      access: (setup) => access(setup, () => controller.hear("access", null)),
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
export function runProgram(args: readonly string[]) {
  const child = Bun.spawn(
    [process.execPath, join(import.meta.dir, "../bin.ts"), ...args],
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

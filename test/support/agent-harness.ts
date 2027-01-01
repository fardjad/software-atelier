import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitChangeTracker } from "../../src/infrastructure/adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { LoadedWorkspaceExtension } from "../../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { linkToApp } from "../../src/infrastructure/controller/app-link.ts";
import { BUN_OPTIONS } from "../../src/infrastructure/controller/bun-options.ts";
import {
  type ControllerTimes,
  createController,
  type InstanceEvents,
  type StartInstance,
} from "../../src/infrastructure/controller/controller.ts";
import { createStartInstance } from "../../src/infrastructure/controller/instance-process.ts";
import type { ModelAccesses } from "../../src/infrastructure/controller/model-access.ts";
import {
  type AgentsState,
  NO_ACCESS,
} from "../../src/infrastructure/protocol/agents.ts";
import type {
  ControllerSetup,
  InstanceSetup,
} from "../../src/infrastructure/protocol/controller.ts";
import { localNameOf, type Signal } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { testProgram } from "./allowed-extensions.ts";
import { createTestUseCases, type UseCases } from "./atelier.ts";
import { asSam, fetchAsSam, signInTo, socketAsSam } from "./signed-in.ts";
import { startWebAppOfSam } from "./web-app.ts";

export { accessTo, SLOWER } from "./agent-setup.ts";

import { startModelService } from "./model-service.ts";

/** What a test has to undo. */
export const cleanups: (() => Promise<unknown>)[] = [];
// Bun scopes hooks to the test file that registers them, but caches this module.
export async function cleanUpAgents() {
  let firstError: unknown;
  for (const clean of cleanups.splice(0).reverse()) {
    try {
      await clean();
    } catch (err) {
      firstError ??= err;
    }
  }
  if (firstError !== undefined) throw firstError;
}

export const FAST: Partial<ControllerTimes> = {
  claimForMs: 900,
  renewMs: 150,
  marginMs: 300,
  activeMs: 900,
  tickMs: 25,
  interruptMs: 200,
  minuteMs: 60_000,
};

let patienceMs = 4000;

export async function until<T>(
  what: string,
  check: () => T | Promise<T>,
): Promise<NonNullable<T>> {
  // Less than the limit of a test, so that the message is seen.
  const end = Date.now() + patienceMs;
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
  refresh: async () => {},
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
  // Agents work in this folder, so nothing else may be in it.
  const project = await mkdtemp(join(tmpdir(), "atelier-controller-"));
  cleanups.push(() => rm(project, { recursive: true, force: true }));
  const dir = join(project, ".atelier");
  const open = (origin: "browser" | "cli") => {
    const events = new InMemoryEventBus();
    const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
    const useCases = createTestUseCases(repo, events, {
      origin,
      changes: new GitChangeTracker(dir, repo),
    });
    return { events, useCases };
  };
  const user = asSam(dir, open("cli").useCases);
  const { access, admin, cli, controller: controllerKey } = await signInTo(dir);
  // The shell of an agent is blocked while a command of Sam may do more than the role.
  await access.manageKeys.end(admin.key.id, cli.key.id);
  const fetchHere = (url: string | URL, init?: RequestInit) =>
    fetchAsSam(dir, url, init);
  const initiative = await user.manageInitiatives.createInitiative({
    title: "Test project",
  });
  const { id: initiativeId } = initiative;
  const localName = localNameOf(initiative);
  for (const agent of [
    "hyperagentic.editor",
    "hyperagentic.implementer",
    "assistant",
  ]) {
    await user.manageRoles.changeSharedSettings([agent], () => ({
      model: "a/model",
      min: 0,
      max: 1,
    }));
  }

  let port = 0;
  let close = async () => {};
  let webUseCases: UseCases;
  const startWeb = async (bindPort = port) => {
    const browser = open("browser");
    webUseCases = browser.useCases;
    const web = await startWebAppOfSam({
      ...browser,
      workspaceDir: dir,
      port: bindPort,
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
    startReal?: StartInstance,
    {
      code,
      ...more
    }: Partial<Parameters<typeof createController>[0]> & {
      readonly code?: string;
    } = {},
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
    const logged: string[] = [];
    let refused: string | undefined;
    const app = linkToApp({
      find: async () => ({ url: url(), key: controllerKey.token }),
      ...(code ? { code } : {}),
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
      startInstance: startReal ?? startInstance,
      log: (text) => logged.push(text),
      access: (setup) => access(setup, () => controller.hear("access", null)),
      times: { ...FAST, ...times },
      ...more,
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
      logged,
      instance: (n = 0) => until(`instance ${n}`, () => instances[n]),
      /** The connection breaks and nothing says goodbye, as after a crash. */
      crash: () => app.close(),
    };
  };

  const comment = async (body: string, page = "goals", agent?: string) => {
    const { id } = await user.comments.addComment({
      phase: "discover",
      target: { kind: "page", id: page },
      body,
      author: "human",
      ...(agent ? { agent } : {}),
    });
    const signal = await user.comments.sendQueuedComments();
    if (!signal) throw new Error("Nothing was sent");
    return { id, signal };
  };
  const taskOf = async ({ signal }: { readonly signal: Signal }) =>
    (await user.readSnapshot.getSnapshot()).signals.find(
      (s) => s.id === signal.id,
    )?.tasks?.[0];

  return {
    project,
    dir,
    user,
    get webRoles() {
      return webUseCases.manageRoles;
    },
    initiativeId,
    localName,
    url,
    connect,
    comment,
    taskOf,
    stopWeb: () => close(),
    startWeb,
    fetch: fetchHere,
    /** What `atelier serve` answers to a browser. */
    get: async (path: string) =>
      (
        await fetchHere(`${url()}/api/initiatives/${initiativeId}/${path}`)
      ).json(),
    /** What the browser draws for an instance. */
    openConsole: async (instanceId: string) => {
      const ws = await socketAsSam(
        dir,
        `ws://localhost:${port}/api/initiatives/${initiativeId}/agents/console/${instanceId}`,
      );
      cleanups.push(async () => ws.close());
      let drawn = "";
      ws.onmessage = (event) => {
        drawn += String(event.data);
      };
      await new Promise((resolve) => {
        ws.onopen = resolve;
      });
      ws.send(JSON.stringify({ type: "size", cols: 100, rows: 30 }));
      return {
        drawn: () => drawn,
        type: (data: string) =>
          ws.send(JSON.stringify({ type: "input", data })),
      };
    },
    /** What a browser tab receives. */
    watch: async () => {
      const ws = await socketAsSam(
        dir,
        `ws://localhost:${port}/api/initiatives/${initiativeId}/agents/state`,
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

/** Real instances, without the skills and settings of the person who runs the test. */
export async function realInstances(
  env: Readonly<Record<string, string>> = {},
): Promise<StartInstance> {
  // On a busy machine, their start alone can take seconds. These tests have a higher limit.
  patienceMs = 15_000;
  cleanups.push(async () => {
    patienceMs = 4000;
  });
  const home = await mkdtemp(join(tmpdir(), "atelier-home-"));
  const start = createStartInstance({
    retryDelayMs: 10,
    env: { ...process.env, HOME: home, ...env },
  });
  const started: ReturnType<StartInstance>[] = [];
  cleanups.push(async () => {
    await Promise.all(started.map((p) => p.quit()));
    await rm(home, { recursive: true, force: true });
  });
  return (setup, events) => {
    const proc = start(setup, events);
    started.push(proc);
    return proc;
  };
}

export function modelService(
  ...args: Parameters<typeof startModelService>
): ReturnType<typeof startModelService> {
  const service = startModelService(...args);
  cleanups.push(() => service.stop());
  return service;
}

/** Runs the program itself, and collects what it prints. */
export function runProgram(args: readonly string[]) {
  const child = Bun.spawn(
    [process.execPath, ...BUN_OPTIONS, ...testProgram(...args)],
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

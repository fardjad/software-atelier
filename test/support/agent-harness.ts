import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { GitChangeTracker } from "../../src/infrastructure/adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { LoadedWorkspaceExtension } from "../../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { linkToApp } from "../../src/infrastructure/controller/app-link.ts";
import { BUN_OPTIONS } from "../../src/infrastructure/controller/bun-options.ts";
import {
  type ControllerTimes,
  createController,
  type InstanceEvents,
  type StartInstance,
} from "../../src/infrastructure/controller/controller.ts";
import { runInstance } from "../../src/infrastructure/controller/instance/run-instance.ts";
import { createStartInstance } from "../../src/infrastructure/controller/instance-process.ts";
import type { ModelAccesses } from "../../src/infrastructure/controller/model-access.ts";
import {
  type AgentsState,
  NO_ACCESS,
} from "../../src/infrastructure/protocol/agents.ts";
import type {
  ControllerSetup,
  FromInstance,
  InstanceSetup,
} from "../../src/infrastructure/protocol/controller.ts";
import { createPeer } from "../../src/infrastructure/shared/peer.ts";
import { TIMERS, type Timers } from "../../src/infrastructure/shared/timers.ts";
import { localNameOf, type Signal } from "../../src/model/index.ts";
import { testProgram } from "./allowed-extensions.ts";
import { createTestUseCases, type UseCases } from "./atelier.ts";
import { openBrowser } from "./browser.ts";
import { temporaryFolder, testDisk } from "./memory-disk.ts";
import { startServerOfSam } from "./server.ts";
import { asSam, fetchAsSam, signInTo, socketAsSam } from "./signed-in.ts";
import { testTimers } from "./timers.ts";
import { aMoment, turn, until } from "./turns.ts";
import { newWorkspace, repositoryOf } from "./workspace.ts";

export { accessTo, LONG_CLAIMS, SLOWER } from "./agent-setup.ts";

import { startModelService } from "./model-service.ts";
import type { PlayedChanges } from "./played-changes.ts";
import { playedPi } from "./played-pi.ts";
import { playedShell } from "./played-shell.ts";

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
  /** Says that a request to its model cost this, in dollars. Null if nobody knows. */
  spend(cost: number | null): void {
    this.events.hear("usage", {
      at: new Date().toISOString(),
      model: "a/model",
      input: 1000,
      cached: 800,
      cacheWrite: 0,
      output: 100,
      cost,
    });
  }
  settle(text = "", error?: string): void {
    this.events.hear("settled", {
      aborted: false,
      text,
      ...(error ? { error } : {}),
    });
  }
}

/** A server with one initiative, and controllers whose instances the test plays. */
export async function setUpAgents(
  options: {
    readonly extensions?: readonly LoadedWorkspaceExtension[];
    /** In `test/real/`: the server watches the files, and Git finds out what changed. */
    readonly onDisk?: boolean;
    /** What the test says that agents changed in the project. */
    readonly changes?: PlayedChanges;
  } = {},
) {
  const timers = testTimers();
  // Agents work in this folder, so nothing else may be in it.
  const dir = newWorkspace();
  const project = dirname(dir);
  // The server watches the files on a disk. In memory, it hears of a change directly.
  const shared = new InMemoryEventBus();
  const open = (origin: "browser" | "cli") => {
    const events = options.onDisk ? new InMemoryEventBus() : shared;
    const repo = repositoryOf(dir);
    const useCases = createTestUseCases(repo, events, {
      origin,
      ...(options.onDisk ? { changes: new GitChangeTracker(dir, repo) } : {}),
      ...(options.changes ? { changes: options.changes } : {}),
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
    const web = await startServerOfSam({
      ...browser,
      workspaceDir: dir,
      port: bindPort,
      timers,
      selfDev: false,
      // Agents need no UI.
      assetsDir: dir,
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
    let starting: Promise<unknown> | undefined;
    const startInstance: StartInstance = (setup, events) => {
      const instance = new FakeInstance(setup, events);
      instances.push(instance);
      void turn()
        .then(() => starting)
        .then(() => events.hear("ready", null));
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
    let keptOut = 0;
    let claims = 0;
    const calls: string[] = [];
    let held: Promise<unknown> | undefined;
    let setup: ControllerSetup | undefined;
    const link = linkToApp({
      find: async () => ({ url: url(), key: controllerKey.token }),
      ...(code ? { code } : {}),
      initiativeId,
      controllerId: crypto.randomUUID(),
      hear: (name, data) => {
        controller.hear(name, data);
        if (name === "setup") setup = data as ControllerSetup;
      },
      onConnection: (connected) => controller.onConnection(connected),
      onPlaceKept: () => {
        keptOut++;
      },
      onRefused: (reason) => {
        refused = reason;
      },
      timers,
    });
    const app: typeof link = {
      ...link,
      call: async (name, input) => {
        calls.push(name);
        if (name === "active") await held;
        if (name !== "claim") return link.call(name, input);
        claims++;
        try {
          return await link.call(name, input);
        } finally {
          claims--;
        }
      },
    };
    const controller = createController({
      app,
      startInstance: startReal ?? startInstance,
      log: (text) => logged.push(text),
      access: (setup) => access(setup, () => controller.hear("access", null)),
      times: { ...FAST, ...times },
      timers,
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
      /** How often it was told to wait, because another controller may come back. */
      keptOut: () => keptOut,
      /** What the controller knows, which can be later than what a browser shows. */
      setup: () => setup,
      /** The names of everything that it asked the server. */
      calls,
      /** Until this is over, the server does not get to know which agents run. */
      holdActive: (over: Promise<unknown>) => {
        held = over;
      },
      /** Until this is over, an instance that starts is not ready. */
      holdReady: (over: Promise<unknown>) => {
        starting = over;
      },
      /** A claim on its way knows only who was free when it left. */
      isClaiming: () => claims > 0,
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
    /** Moves the time forward for the server, its controllers, and their claims. */
    moveOn: timers.moveOn,
    timers,
    /**
     * Moves it in small steps until something has happened, such as a new connection. Work that
     * goes on meanwhile needs real time, so use `moveOn` if you know how long it takes.
     */
    untilLater: <T>(what: string, check: () => T | Promise<T>) =>
      until(what, async () => {
        const found = await check();
        if (found) return found;
        await timers.moveOn(150);
        await aMoment();
        return null;
      }),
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
    /** The UI itself, as Sam sees it. */
    browse: async (path: string) => {
      const address = `/initiatives/${localName}${path}`;
      const browser = await openBrowser(new URL(url()), address, admin.token);
      cleanups.push(() => browser.close());
      return browser;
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
        /** Nobody takes it before the controller is there, as the browser shows too. */
        act: (action: object) => {
          const send = () => ws.send(JSON.stringify(action));
          if (state?.connected) send();
          else void until("a controller", () => state?.connected).then(send);
        },
      };
    },
  };
}

const NO_COMMANDS = playedShell((command) => {
  throw new Error(`The test does not play this command: ${command}`);
});

/** An instance that waits for something looks again right away. */
const IMPATIENT: Timers = {
  ...TIMERS,
  sleep: turn,
};

/**
 * Instances with the real Pi, in the process of the test, because a process for each takes half a
 * second. Its files are on `testDisk`. Use `realInstances` for what depends on the process, such as
 * its commands.
 */
export async function piInstances(
  user: {
    readonly home?: string;
    /** Where the user keeps what belongs to Pi. */
    readonly piDir?: string;
    /** What runs the commands of the agents. Without it, they have no shell that works. */
    readonly shell?: BashOperations;
    /** What the code of the extensions in `piDir` does, by the name of the file. */
    readonly extensions?: Parameters<typeof playedPi>[0]["extensions"];
  } = {},
): Promise<StartInstance> {
  const home = user.home ?? (await temporaryFolder());
  const {
    piDir = join(home, ".pi", "agent"),
    shell = NO_COMMANDS,
    extensions = {},
  } = user;
  const before = { ...process.env };
  // Pi must not find the skills and settings of the person who runs the test.
  Object.assign(process.env, {
    HOME: home,
    PI_CODING_AGENT_DIR: join(home, "pi"),
    PI_OFFLINE: "1",
  });
  const started: ReturnType<StartInstance>[] = [];
  cleanups.push(async () => {
    await Promise.all(started.map((p) => p.quit()));
    for (const name of ["HOME", "PI_CODING_AGENT_DIR", "PI_OFFLINE"]) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
    await testDisk.removeTree(home);
  });
  return (setup, events) => {
    const own = join(home, `instance-${started.length}`);
    let receive: (message: unknown) => void = () => {};
    // Both sides only get what JSON can carry, as between two processes.
    const copy = (message: unknown) => JSON.parse(JSON.stringify(message));
    const peer = createPeer({
      send: (message) => queueMicrotask(() => receive(copy(message))),
      answer: async (name, input) =>
        name === "setup"
          ? {
              ...setup,
              home: own,
              piDir,
              privateDirs: [],
              workspaceDir: join(setup.cwd, ".atelier"),
              retryDelayMs: 10,
            }
          : events.answer(name, input),
      hear: (name, data) =>
        events.hear(name as keyof FromInstance, data as never),
    });
    const running = runInstance({
      send: (message) => queueMicrotask(() => peer.receive(copy(message))),
      onMessage: (next) => {
        receive = next;
      },
      endCommands: async () => {},
      setTasks: () => {},
      timers: IMPATIENT,
      disk: testDisk,
      pi: playedPi({
        cwd: setup.cwd,
        shell,
        extensions,
        skillFolders: [join(home, ".agents", "skills"), join(piDir, "skills")],
      }),
      system: () => "a test",
      serverEnvironment: {},
    });
    const instance: ReturnType<StartInstance> = {
      tell: (name, data) => peer.tell(name, data),
      freeze: (frozen) => peer.tell("freeze", { frozen }),
      quit: async () => {
        await (await running).stop();
        peer.close();
        events.onExit("");
      },
    };
    started.push(instance);
    return instance;
  };
}

/** Real instances, without the skills and settings of the person who runs the test. */
export async function realInstances(
  env: Readonly<Record<string, string>> = {},
): Promise<StartInstance> {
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

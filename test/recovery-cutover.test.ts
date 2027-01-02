/** The handoff to recovery happens only once no program from before it can write. */
import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  activateIfAlone,
  handOff,
} from "../src/infrastructure/adapters/handoff/cutover.ts";
import {
  argvOf,
  type Processes,
} from "../src/infrastructure/adapters/handoff/workspace-writers.ts";
import { testDisk } from "./support/memory-disk.ts";
import { openAsSam } from "./support/signed-in.ts";
import { testTimers } from "./support/timers.ts";
import { aMoment } from "./support/turns.ts";
import { newWorkspace } from "./support/workspace.ts";

/** A project whose workspace an earlier version used. */
async function setup() {
  const dir = newWorkspace();
  const useCases = openAsSam(dir, new InMemoryEventBus(), {
    origin: "browser",
  });
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const marker = join(dir, ".local", "recovery.json");
  // A new workspace has recovery from the start, and one from before has not.
  const isActive = () => testDisk.kind(marker) !== null;
  expect(isActive()).toBe(true);
  await testDisk.unlink(marker);
  return { project: dirname(dir), dir, useCases, isActive };
}

interface Running {
  readonly pid: number;
  readonly command: string;
  readonly folder: string;
  readonly parent?: number;
  /** The signal that ends it. */
  readonly endsOn?: NodeJS.Signals;
  /** When it was created, which only Windows says. */
  readonly started?: bigint;
  /** It belongs to somebody else. */
  readonly unread?: true;
  /** Bun runs it from this file, and not a program named `atelier`. */
  readonly script?: string;
}

const OWN = 10;

/**
 * A machine on which only these programs run, next to the command itself. `onEnd` says what takes
 * the id of one that ended.
 */
function machineWith(
  own: Pick<Running, "folder" | "parent" | "started">,
  all: Running[],
  {
    ofAgent = false,
    onEnd,
  }: {
    readonly ofAgent?: boolean;
    readonly onEnd?: (pid: number) => Running | undefined;
  } = {},
) {
  const running = new Map<number, Running>(
    [{ pid: OWN, command: "recovery", ...own }, ...all].map((p) => [p.pid, p]),
  );
  const signals: string[] = [];
  const processes: Processes = {
    own: OWN,
    ofAgent,
    list: async () =>
      [...running.values()].map(
        ({ pid, parent = 1, command, started, unread, script }) => ({
          pid,
          parent,
          ...(started === undefined ? {} : { started }),
          ...(unread
            ? { unread, argv: [command] }
            : {
                argv:
                  command === "sleep"
                    ? ["sleep", "60"]
                    : script
                      ? ["bun", "--no-env-file", script, command]
                      : ["atelier", command],
              }),
        }),
      ),
    folderOf: async (pid) => running.get(pid)?.folder ?? null,
    workspaceVariableOf: async () => undefined,
    signal: ({ pid }, name) => {
      signals.push(`${name} ${pid}`);
      const { endsOn = "SIGTERM" } = running.get(pid) ?? {};
      if (name !== endsOn) return;
      running.delete(pid);
      const next = onEnd?.(pid);
      if (next) running.set(pid, next);
    },
  };
  return { processes, running, signals };
}

describe("the handoff", () => {
  test("names every process of the workspace, and changes nothing", async () => {
    const { project: folder, dir, useCases, isActive } = await setup();
    const { processes, signals } = machineWith({ folder }, [
      { pid: 20, command: "serve", folder },
      { pid: 30, command: "listen", folder },
      // Of another workspace, so it does not matter.
      { pid: 40, command: "listen", folder: "/elsewhere" },
    ]);
    const refused = handOff({
      workspaceDir: dir,
      listSignals: async () =>
        (await useCases.readSnapshot.getSnapshot()).signals,
      log: () => {},
      processes,
      disk: testDisk,
    });
    await expect(refused).rejects.toThrow(
      "These processes use the workspace:\n  20  atelier serve\n  30  atelier listen\nStop them",
    );
    expect([signals, isActive()]).toEqual([[], false]);
  });

  test("names a server once that the command from npm started on Windows, and stops both", async () => {
    const { project: folder, dir, isActive } = await setup();
    const script = join(folder, "npm/src/bin.ts");
    await testDisk.makeFolder(join(folder, "npm/src"));
    await testDisk.write(
      join(folder, "npm/package.json"),
      JSON.stringify({ name: "software-atelier" }),
    );
    await testDisk.write(script, "");
    const { processes, running } = machineWith({ folder }, [
      { pid: 20, command: "serve", folder },
      { pid: 21, command: "serve", folder, parent: 20, script },
      // Somebody else started this one.
      { pid: 30, command: "serve", folder, script },
    ]);
    const run = (stop: boolean) =>
      handOff({
        workspaceDir: dir,
        listSignals: async () => [],
        stop,
        log: () => {},
        processes,
        disk: testDisk,
      });
    await expect(run(false)).rejects.toThrow(
      "These processes use the workspace:\n  21  atelier serve\n  30  atelier serve\nStop them",
    );
    await run(true);
    expect([...running.keys()]).toEqual([OWN]);
    expect(isActive()).toBe(true);
  });

  test("is refused to an agent of a controller, which would stop with it", async () => {
    const { project: folder, dir, isActive } = await setup();
    const { processes } = machineWith({ folder, parent: 21 }, [
      { pid: 20, command: "controller", folder },
      { pid: 21, command: "sleep", folder, parent: 20 },
    ]);
    const refused = handOff({
      workspaceDir: dir,
      listSignals: async () => [],
      stop: true,
      log: () => {},
      processes,
      disk: testDisk,
    });
    await expect(refused).rejects.toThrow("A controller started this command");
    expect(isActive()).toBe(false);
  });

  test("waits for built-in agents, gives out no work meanwhile, and then stops the others", async () => {
    const { project: folder, dir, useCases, isActive } = await setup();
    await useCases.sendSignal.send({
      tasks: [{ action: "x", message: "Before" }],
    });
    const before = await useCases.claimTasks.claimNext();
    const message = await useCases.claimTasks.startMessage("Look", 60_000, {
      agent: "hyperagentic.implementer",
      instance: "instance-1",
    });
    await useCases.sendSignal.send({
      tasks: [{ action: "x", message: "New" }],
    });
    const { processes, running, signals } = machineWith({ folder }, [
      // A watching server does not end on SIGTERM.
      { pid: 20, command: "serve", folder, endsOn: "SIGKILL" },
      { pid: 30, command: "controller", folder },
      { pid: 31, command: "sleep", folder: "/", parent: 30 },
      { pid: 40, command: "listen", folder: "/elsewhere" },
    ]);
    const timers = testTimers();
    const said: string[] = [];
    const waiting = Promise.withResolvers<void>();
    const handoff = handOff({
      workspaceDir: dir,
      listSignals: async () =>
        (await useCases.readSnapshot.getSnapshot()).signals,
      stop: true,
      log: (text) => {
        said.push(text);
        waiting.resolve();
      },
      processes,
      disk: testDisk,
      timers,
    });
    await waiting.promise;
    expect(said.join()).toContain("Waiting for the built-in agents");
    expect(await useCases.claimTasks.claimNext()).toBeNull();
    expect([signals, isActive()]).toEqual([[], false]);

    const finish = (claim: typeof message | null) =>
      useCases.finishTasks.finish({
        taskIds: claim?.tasks.map((task) => task.id) ?? [],
        claimId: claim?.claimId ?? "",
        result: "done",
        summary: "Done",
      });
    await finish(message);
    let done = false;
    void handoff.finally(() => {
      done = true;
    });
    while (!done) {
      await timers.moveOn(500);
      await aMoment();
    }
    expect(await handoff).toContain("Recovery is active.");
    expect(signals).toEqual([
      "SIGTERM 20",
      "SIGTERM 30",
      "SIGTERM 31",
      "SIGKILL 20",
    ]);
    expect([...running.keys()]).toEqual([OWN, 40]);
    expect(isActive()).toBe(true);

    // The claim from before survives, recovery saves its result, and work is given out again.
    await finish(before);
    expect(testDisk.kind(join(dir, ".local", "generation"))).toBe("file");
    expect((await useCases.claimTasks.claimNext())?.tasks[0]?.message).toBe(
      "New",
    );
  });

  test("is refused to an agent at once, also if nobody knows who started the command", async () => {
    const { project: folder, dir, isActive } = await setup();
    const { processes, signals } = machineWith(
      // The shell in between is gone, and so is the way to the controller.
      { folder, parent: 21 },
      [{ pid: 20, command: "controller", folder }],
      { ofAgent: true },
    );
    const refused = handOff({
      workspaceDir: dir,
      listSignals: async () => {
        throw new Error("It waits for agents");
      },
      stop: true,
      force: true,
      log: () => {},
      processes,
      disk: testDisk,
    });
    await expect(refused).rejects.toThrow("A built-in agent started this");
    expect([signals, isActive()]).toEqual([[], false]);
  });

  test("stops no program that only has the id of one that ended", async () => {
    const { project: folder, dir, isActive } = await setup();
    const { processes, running, signals } = machineWith(
      { folder, started: 90n },
      [
        { pid: 30, command: "controller", folder, started: 50n },
        { pid: 31, command: "sleep", folder, parent: 30, started: 60n },
        // Older than the controller, so another program with this id started it.
        { pid: 32, command: "sleep", folder, parent: 30, started: 40n },
      ],
      {
        onEnd: (pid) =>
          pid === 31
            ? { pid, command: "sleep", folder: "/", started: 99n }
            : undefined,
      },
    );
    const done = await handOff({
      workspaceDir: dir,
      listSignals: async () => [],
      stop: true,
      log: () => {},
      processes,
      disk: testDisk,
      timers: testTimers(),
    });
    expect(done).toContain("Recovery is active.");
    expect(signals).toEqual(["SIGTERM 30", "SIGTERM 31"]);
    expect([...running.keys()]).toEqual([OWN, 32, 31]);
    expect(isActive()).toBe(true);
  });

  test("names a program that it may not read, and goes on with --force", async () => {
    const { project: folder, dir, isActive } = await setup();
    const { processes, running } = machineWith({ folder }, [
      { pid: 20, command: "atelier.exe", folder, unread: true },
      { pid: 21, command: "notepad.exe", folder, unread: true },
      { pid: 22, command: "listen", folder },
    ]);
    const activate = (options: { stop?: boolean; force?: boolean }) =>
      handOff({
        workspaceDir: dir,
        listSignals: async () => [],
        log: () => {},
        processes,
        disk: testDisk,
        ...options,
      });
    // It found one that uses the workspace, so it does not matter what the user says.
    await expect(activate({ force: true })).rejects.toThrow(
      "These processes use the workspace:\n  22  atelier listen\n",
    );
    running.delete(22);
    const refused = activate({ stop: true });
    await expect(refused).rejects.toThrow("  20  atelier.exe\nStop them");
    await expect(refused).rejects.not.toThrow("notepad");
    expect(await activateIfAlone(dir, { processes, disk: testDisk })).toContain(
      "  20  atelier.exe\n",
    );
    expect(isActive()).toBe(false);
    expect(await activate({ force: true })).toContain("Recovery is active.");
  });

  test("comes by itself with a server that runs alone, and otherwise the server says how", async () => {
    const { project: folder, dir, isActive } = await setup();
    const { processes, running } = machineWith({ folder }, [
      { pid: 30, command: "listen", folder },
    ]);
    expect(await activateIfAlone(dir, { processes, disk: testDisk })).toContain(
      "atelier recovery activate --stop",
    );
    expect(isActive()).toBe(false);
    running.delete(30);
    expect(
      await activateIfAlone(dir, { processes, disk: testDisk }),
    ).toBeNull();
    expect(isActive()).toBe(true);
  });
});

test.each([
  ["atelier", ["atelier", "serve"]],
  ["/my programs/atelier", ["/my programs/atelier", "serve", "--port", "1"]],
  ["bun", ["bun", "/my programs/src/cli.ts", "serve"]],
  ["atelier", ["atelier", "serve", "--workspace", "/my project/.atelier"]],
  ["atelier", ["atelier", "serve", "--workspace=/my project/.atelier", "-x"]],
  ["atelier", ["atelier", "page", "get", "-w", ".atelier", "goals"]],
  ["atelier", ["atelier", "page", "get", "-w", "/other", "goals"]],
])("finds the arguments of %s in a line of ps", (program, argv) => {
  expect(argvOf(argv.join(" "), program)).toEqual(argv);
});

/** The handoff to recovery happens only once no program from before it can write. */
import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  activateIfAlone,
  handOff,
} from "../src/infrastructure/adapters/handoff/cutover.ts";
import type { Processes } from "../src/infrastructure/adapters/handoff/workspace-writers.ts";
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
}

const OWN = 10;

/** A machine on which only these programs run, next to the command itself. */
function machineWith(own: Pick<Running, "folder" | "parent">, all: Running[]) {
  const running = new Map<number, Running>(
    [{ pid: OWN, command: "recovery", ...own }, ...all].map((p) => [p.pid, p]),
  );
  const signals: string[] = [];
  const processes: Processes = {
    own: OWN,
    list: async () =>
      [...running.values()].map(({ pid, parent = 1, command }) => ({
        pid,
        parent,
        argv: command === "sleep" ? ["sleep", "60"] : ["atelier", command],
      })),
    folderOf: async (pid) => running.get(pid)?.folder ?? null,
    workspaceVariableOf: async () => undefined,
    signal: (pid, name) => {
      signals.push(`${name} ${pid}`);
      const { endsOn = "SIGTERM" } = running.get(pid) ?? {};
      if (name === endsOn) running.delete(pid);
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
      // A watching web app does not end on SIGTERM.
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

  test("comes by itself with a web app that runs alone, and otherwise the web app says how", async () => {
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

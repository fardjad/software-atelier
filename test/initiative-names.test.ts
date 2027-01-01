import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { dirname, join, relative } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import type { SecretStore } from "../src/infrastructure/adapters/secret-store.ts";
import {
  openProjectKeys,
  savedKeysOf,
} from "../src/infrastructure/controller/project-keys.ts";
import { createRunHistory } from "../src/infrastructure/web-server/run-history.ts";
import { createUsageLog } from "../src/infrastructure/web-server/usage-log.ts";
import {
  externalAgentIdOf,
  type Initiative,
  localNameOf,
  type TaskStatus,
} from "../src/model/index.ts";
import { moveTime } from "./support/clock.ts";
import { testDisk } from "./support/memory-disk.ts";
import { runHere, startHere } from "./support/program.ts";
import {
  actorOfSam,
  fetchAsSam,
  openAsSam,
  signInTo,
} from "./support/signed-in.ts";
import { until } from "./support/turns.ts";
import {
  closeWebApps,
  startWebAppOfSam,
  webAppFor,
} from "./support/web-app.ts";
import {
  keepInMemory,
  newWorkspace,
  savedFile,
  savedFiles,
} from "./support/workspace.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function open(dir: string, origin: "browser" | "cli" = "browser") {
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events, { origin });
  return { useCases, events };
}

async function serve(dir: string) {
  const { server } = await webAppFor(dir);
  const { controller } = await signInTo(dir);
  return { url: `http://localhost:${server.port}`, key: controller.token };
}

const inFolder = (dir: string, args: readonly string[]) => [
  ...args,
  ...["--format", "json", "--workspace", dir],
];

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const { out, err, code } = await runHere(inFolder(dir, args));
  return { stdout: out, stderr: err, code };
}

const initiativesIn = (dir: string) =>
  testDisk.list(join(dir, "initiatives")).catch(() => [] as string[]);

const USAGE = {
  roleId: "hyperagentic.editor",
  instanceId: "editor-1",
  model: "m",
  input: 1,
  cached: 0,
  cacheWrite: 0,
  output: 1,
  cost: 2,
};

/**
 * Gives an initiative everything that stays on this machine: a finished task with its entry in the
 * inbox, one that waits for an answer, one that is ready, and what its agents did and cost.
 */
async function use(dir: string, initiative: Initiative) {
  const { useCases } = open(dir);
  const name = localNameOf(initiative);
  const sam = await actorOfSam(dir, "browser");
  await useCases.contentChanges.inInitiative(initiative.id, async () => {
    await useCases.savePage.upsertPage({
      slug: "spec",
      phase: "discuss",
      title: "Spec",
      summary: "",
      body: "Text",
    });
    await useCases.saveRecord.upsertRecord(
      "questions",
      { title: "Which one?" },
      "q1",
    );
    for (const result of ["done", "waiting", undefined] as const) {
      await useCases.comments.addComment({
        phase: "discuss",
        target: { kind: "page", id: "spec", label: "Spec" },
        body: `For ${initiative.title}`,
      });
      await useCases.comments.sendQueuedComments();
      if (!result) continue;
      const work = await useCases.claimTasks.claimNext(
        undefined,
        undefined,
        undefined,
        {
          external: true,
          agent: "t",
          initiativeId: initiative.id,
          actor: sam,
        },
      );
      await useCases.finishTasks.finish({
        taskIds: (work?.tasks ?? []).map((t) => t.id),
        claimId: work?.claimId ?? "",
        result,
        summary: "Did it",
        ...(result === "waiting"
          ? { waitsFor: { collection: "questions", id: "q1" } }
          : {}),
      });
    }
    await useCases.manageRoles.savePersonalSettings("hyperagentic.editor", {
      model: "mine",
    });
  });
  await useCases.manageExternalAgents.announceExternalAgent({
    id: "claude-code",
    name: "Claude Code",
    owner: sam,
    initiativeId: initiative.id,
  });
  await createUsageLog(dir, testDisk).add(name, {
    ...USAGE,
    at: new Date().toISOString(),
  });
  await createRunHistory(dir, testDisk).add(name, "run-1", [
    { kind: "text", text: "Hello" },
  ]);
}

/** What this machine knows about an initiative. */
async function localDataOf(dir: string, initiative: Initiative) {
  const { useCases } = open(dir);
  const name = localNameOf(initiative);
  return useCases.contentChanges.inInitiative(initiative.id, async () => {
    const { signals, inbox } = await useCases.readSnapshot.getSnapshot();
    const mine = (e: { readonly initiativeId: string }) =>
      e.initiativeId === initiative.id;
    return {
      tasks: signals
        .filter(mine)
        .flatMap((signal) => (signal.tasks ?? []).map((task) => task.status))
        .sort(),
      inbox: inbox.filter(mine).length,
      agents: (await useCases.manageExternalAgents.listExternalAgents()).filter(
        mine,
      ).length,
      model: (await useCases.manageRoles.listRoleSettings())[
        "hyperagentic.editor"
      ]?.personal.model,
      cost: (await createUsageLog(dir, testDisk).read(name)).total.cost,
      runs:
        (await createRunHistory(dir, testDisk).read(name, "run-1"))?.length ??
        0,
    };
  });
}
const NOTHING = {
  tasks: [] as TaskStatus[],
  inbox: 0,
  agents: 0,
  model: undefined,
  cost: 0,
  runs: 0,
};
const EVERYTHING = {
  tasks: ["done", "ready", "waiting"] as TaskStatus[],
  inbox: 2,
  agents: 1,
  model: "mine",
  cost: 2,
  runs: 1,
};

/** Moves an initiative away and back, as a change of the branch does. */
function branch(dir: string, id: string) {
  const here = join(dir, "initiatives", id);
  const elsewhere = join(dir, "..", `${id}-elsewhere`);
  return {
    leave: () => testDisk.rename(here, elsewhere),
    back: () => testDisk.rename(elsewhere, here),
  };
}

test("the id of an initiative is used once, and the command and the browser say so", async () => {
  const dir = newWorkspace();
  const { useCases } = open(dir);
  await useCases.manageInitiatives.createInitiative({ title: "Payments" });
  const again = await cli(dir, "initiative", "create", "--title", "Payments!");
  expect(again.code).toBe(1);
  expect(again.stderr).toContain('"payments"');
  expect(again.stderr).toContain("--id");

  const url = `${(await serve(dir)).url}/api/initiatives`;
  const post = async (body: object) => {
    const res = await fetchAsSam(dir, url, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const taken = await post({ title: "Payments", id: "payments" });
  expect(taken).toMatchObject({ status: 400, body: { idProblem: true } });
  expect(taken.body.error).toContain('"payments"');
  expect(await initiativesIn(dir)).toEqual(["payments"]);
  expect(await post({ title: "Payments", id: "payments-2" })).toMatchObject({
    status: 201,
    body: { id: "payments-2" },
  });
  await expect(
    useCases.manageInitiatives.createInitiative({ title: "X", id: "../x" }),
  ).rejects.toThrow("cannot be an id");
  expect((await initiativesIn(dir)).sort()).toEqual(["payments", "payments-2"]);
});

describe("a workspace without an initiative", () => {
  test("stays empty until the user creates one", async () => {
    const dir = newWorkspace();
    const { url } = await serve(dir);
    const listener = startHere(
      inFolder(dir, [
        ...["listen", "--agent", "t", "--initiative", "payments", "--once"],
      ]),
    );
    cleanups.push(listener.stop);

    const shown = await fetchAsSam(dir, `${url}/api/initiatives/payments`);
    expect(shown.status).toBe(404);
    expect(await shown.json()).toMatchObject({ initiativeNotFound: true });
    const results = await Promise.all(
      [
        ["drift"],
        ["outline"],
        ["page", "upsert", "--slug", "p", "--phase", "discuss", "--title", "P"],
      ].map((args) => cli(dir, ...args)),
    );
    for (const { code, stderr } of results) {
      expect(code).toBe(1);
      expect(stderr).toContain("no initiative yet");
    }
    const list = await cli(dir, "initiative", "list");
    expect(JSON.parse(list.stdout)).toEqual({ initiatives: [] });
    expect((await cli(dir, "playbook", "list")).code).toBe(0);
    expect(
      (await (await fetchAsSam(dir, `${url}/api/initiatives`)).json())
        .playbooks,
    ).not.toBeEmpty();
    expect(await initiativesIn(dir)).toEqual([]);

    const created = await fetchAsSam(dir, `${url}/api/initiatives`, {
      method: "POST",
      body: JSON.stringify({ title: "Payments", id: "payments" }),
    });
    expect(created.status).toBe(201);
    expect(await initiativesIn(dir)).toEqual(["payments"]);
    expect(
      (await fetchAsSam(dir, `${url}/api/initiatives/payments`)).status,
    ).toBe(200);
    // The listener waited for it.
    const { useCases } = open(dir);
    await useCases.sendSignal.send({ tasks: [{ action: "x", message: "Go" }] });
    expect(await listener.ended).toBe(0);
    expect(JSON.parse(listener.out()).tasks[0].message).toBe("Go");
  });

  test("tells a listener to try again if its initiative came while it looked", async () => {
    const dir = newWorkspace();
    const { useCases, events } = open(dir);
    const { manageInitiatives } = useCases;
    const { close } = await startWebAppOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    cleanups.push(close);
    spyOn(manageInitiatives, "findInitiative").mockImplementationOnce(
      async () => {
        await manageInitiatives.createInitiative({
          title: "Payments",
          id: "payments",
        });
        return null;
      },
    );
    const listener = startHere(
      inFolder(dir, [
        ...["listen", "--agent", "t", "--initiative", "payments", "--once"],
      ]),
    );
    cleanups.push(listener.stop);
    await until("created", async () => (await initiativesIn(dir)).length > 0);
    await useCases.sendSignal.send({ tasks: [{ action: "x", message: "Go" }] });
    expect({ code: await listener.ended, err: listener.err() }).toEqual({
      code: 0,
      err: expect.not.stringContaining("There is no initiative"),
    });
  });

  test("gets the first one from the command once", async () => {
    const dir = newWorkspace();
    expect((await cli(dir, "init")).stderr).toContain("--title");
    expect((await cli(dir, "init", "--title", "Payments")).code).toBe(0);
    const again = await cli(dir, "init", "--title", "Billing");
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("initiative create");
    expect(await initiativesIn(dir)).toEqual(["payments"]);
  });
});

describe("the data of an initiative on this machine", () => {
  test("stays with it if its id changes in Git", async () => {
    const dir = newWorkspace();
    const { useCases } = open(dir);
    const before = await useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await use(dir, before);
    expect(await localDataOf(dir, before)).toEqual(EVERYTHING);
    await testDisk.rename(
      join(dir, "initiatives", "payments"),
      join(dir, "initiatives", "checkout"),
    );
    const now = { ...before, id: "checkout" };
    expect(await localDataOf(dir, now)).toEqual(EVERYTHING);
    // Also after something was saved, which renames the files.
    await open(dir).useCases.manageInitiatives.updateInitiative({
      goal: "New",
    });
    expect(await localDataOf(dir, now)).toEqual(EVERYTHING);
    expect(
      (await open(dir).useCases.claimTasks.claimNext())?.claimId,
    ).toBeString();
    const files = await savedFiles(dir, join(".local", "agents"));
    expect(files).not.toBeEmpty();
    expect(files.filter((f) => f.includes("payments"))).toEqual([]);
  });

  test.each([
    ["next to another one", true],
    ["as the only one", false],
  ])("is gone after a deletion, %s", async (_, hasOther) => {
    const dir = newWorkspace();
    const { useCases } = open(dir);
    const first = await useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await use(dir, first);
    const other = hasOther
      ? await useCases.manageInitiatives.createInitiative({ title: "Billing" })
      : null;
    if (other) await use(dir, other);
    await useCases.manageInitiatives.deleteInitiative(first.id);
    expect(await initiativesIn(dir)).toEqual(other ? ["billing"] : []);
    moveTime(2);
    const second = await useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    expect(second.id).toBe(first.id);
    expect(await localDataOf(dir, second)).toEqual(NOTHING);
    if (other) expect(await localDataOf(dir, other)).toEqual(EVERYTHING);
  });

  test("belongs to one of two branches with the same id", async () => {
    const dir = newWorkspace();
    const { useCases } = open(dir);
    const first = await useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await use(dir, first);
    const main = branch(dir, first.id);
    await main.leave();
    moveTime(2);
    const second = await open(dir).useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    expect(await localDataOf(dir, second)).toEqual(NOTHING);
    await use(dir, second);
    await open(dir).useCases.manageRoles.savePersonalSettings(
      "hyperagentic.editor",
      {
        model: "other",
      },
    );
    // Back on the first branch, and then on the second one again.
    await testDisk.rename(
      join(dir, "initiatives", first.id),
      join(dir, "..", "second-branch"),
    );
    await main.back();
    expect(await localDataOf(dir, first)).toEqual(EVERYTHING);
    await main.leave();
    await testDisk.rename(
      join(dir, "..", "second-branch"),
      join(dir, "initiatives", first.id),
    );
    expect(await localDataOf(dir, second)).toEqual({
      ...EVERYTHING,
      model: "other",
    });
  });

  test.each([
    ["the only one", false],
    ["one of two", true],
  ])("survives a branch without it, as %s", async (_, hasOther) => {
    const dir = newWorkspace();
    const { useCases } = open(dir);
    const first = await useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await use(dir, first);
    // It is busy, so that the listener has nothing to do yet.
    const busy = await useCases.claimTasks.claimNext();
    const other = hasOther
      ? await useCases.manageInitiatives.createInitiative({
          title: "Billing",
        })
      : null;
    await webAppFor(dir);
    const listen = (id: string) => {
      const listener = startHere(
        inFolder(dir, [
          ...["listen", "--agent", `for-${id}`, "--initiative", id, "--once"],
        ]),
      );
      cleanups.push(listener.stop);
      return listener;
    };
    const listener = listen(first.id);
    const second = other && listen(other.id);
    const { actorId } = await actorOfSam(dir);
    const heard = (id: string) =>
      until(`the listener for ${id}`, async () => {
        const agents =
          await open(dir).useCases.manageExternalAgents.listExternalAgents();
        return agents.some(
          (a) => a.id === externalAgentIdOf(`for-${id}`, actorId),
        );
      });
    await heard(first.id);
    if (other) await heard(other.id);

    const { leave, back } = branch(dir, first.id);
    await leave();
    await listener.waitFor("err", "Waiting until it is back");
    if (other && second) {
      const { useCases: there } = open(dir);
      await there.contentChanges.inInitiative(other.id, () =>
        there.sendSignal.send({ tasks: [{ action: "x", message: "For B" }] }),
      );
      await second.ended;
      const work = JSON.parse(second.out());
      expect(work.tasks[0].message).toBe("For B");
      // Only one agent at a time may change files of the project.
      await open(dir, "cli").useCases.finishTasks.finishSignal(
        work.id,
        "Did it",
        work.claimId,
      );
      const { signals } = await there.readSnapshot.getSnapshot();
      expect(signals.every((s) => s.initiativeId === other.id)).toBe(true);
    } else {
      await expect(
        open(dir).useCases.readSnapshot.getSnapshot(),
      ).rejects.toThrow("no initiative yet");
    }
    expect(listener.out()).toBe("");
    await back();

    expect(await localDataOf(dir, first)).toMatchObject({
      ...EVERYTHING,
      tasks: ["done", "running", "waiting"],
      agents: 2,
    });
    await open(dir).useCases.claimTasks.release(
      busy?.signal.id ?? "",
      busy?.claimId ?? "",
    );
    expect(await listener.ended).toBe(0);
    const work = JSON.parse(listener.out());
    expect(work.tasks[0].message).toContain("For Payments");
    expect(listener.err()).toContain("Waiting until it is back");
  });
});

describe("a copied folder", () => {
  const copyOf = async (dir: string) => {
    const [from, to] = ["payments", "copy"].map((id) =>
      join("initiatives", id),
    ) as [string, string];
    for (const path of await savedFiles(dir, from)) {
      await savedFile(dir, to, relative(from, path)).write(
        await savedFile(dir, path).text(),
      );
    }
  };

  test("is refused, and the original keeps its data", async () => {
    const dir = newWorkspace();
    const { useCases } = open(dir);
    const original = await useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await use(dir, original);
    await copyOf(dir);
    const file = savedFile(dir, "initiatives", "copy", "initiative.json");
    const before = await file.text();

    const { stdout } = await cli(dir, "initiative", "list");
    const listed = JSON.parse(stdout);
    expect(listed.initiatives.map((i: Initiative) => i.id)).toEqual([
      "payments",
    ]);
    expect(listed.refusedInitiatives[0].id).toBe("copy");
    expect(listed.refusedInitiatives[0].reason).toContain("createdAt");
    const { url } = await serve(dir);
    const snapshot = await (
      await fetchAsSam(dir, `${url}/api/initiatives`)
    ).json();
    expect(snapshot.refusedInitiatives).toHaveLength(1);
    const outline = await cli(dir, "outline", "--initiative", "copy");
    expect(outline.code).toBe(1);
    expect(await file.text()).toBe(before);
    expect(await localDataOf(dir, original)).toEqual(EVERYTHING);

    // With a time of its own, it is an initiative like any other.
    const createdAt = new Date(0).toISOString();
    await file.write(JSON.stringify({ ...(await file.json()), createdAt }));
    const copy = { ...original, id: "copy", createdAt };
    expect(await localDataOf(dir, copy)).toEqual(NOTHING);
  });

  test("is refused together with the original if nobody can tell them apart", async () => {
    const dir = newWorkspace();
    const { useCases } = open(dir);
    await useCases.manageInitiatives.createInitiative({ title: "Payments" });
    await copyOf(dir);
    await testDisk.removeTree(join(dir, ".local"));
    const refused =
      await open(dir).useCases.manageInitiatives.listRefusedInitiatives();
    expect(refused.map((r) => r.id).sort()).toEqual(["copy", "payments"]);
  });
});

describe("keys and logins", () => {
  function memoryStore() {
    const saved = new Map<string, string>();
    const store: SecretStore = {
      get: async (name) => saved.get(name) ?? null,
      set: async (name, value) => void saved.set(name, value),
      delete: async (name) => void saved.delete(name),
    };
    return { saved, store };
  }
  const keysOf = async (
    store: SecretStore,
    web: Awaited<ReturnType<typeof serve>>,
    id: string,
  ) =>
    openProjectKeys({
      store,
      list: savedKeysOf(web, id),
      log: () => {},
    });
  const ALL = ["models", "models/hyperagentic.editor", `mcp/${"a".repeat(16)}`];
  const save = async (keys: SecretStore | null, value: string) => {
    for (const name of ALL) await keys?.set(name, value);
  };
  const values = (keys: SecretStore | null) =>
    Promise.all(ALL.map((name) => keys?.get(name)));
  const NONE = ALL.map(() => null);

  test("are removed with their initiative, also those that nothing uses", async () => {
    const dir = newWorkspace();
    const { saved, store } = memoryStore();
    const web = await serve(dir);
    const { useCases } = open(dir);
    await useCases.manageInitiatives.createInitiative({ title: "Payments" });
    await save(await keysOf(store, web, "payments"), "first");
    expect(saved.size).toBe(3);
    await useCases.manageInitiatives.deleteInitiative("payments");
    moveTime(2);
    await useCases.manageInitiatives.createInitiative({ title: "Payments" });
    const next = await keysOf(store, web, "payments");
    expect(saved.size).toBe(0);
    expect(await values(next)).toEqual(NONE);
  });

  test("are not shared by two branches, and stay if the id changes", async () => {
    const dir = newWorkspace();
    const { saved, store } = memoryStore();
    const web = await serve(dir);
    await open(dir).useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await save(await keysOf(store, web, "payments"), "first");
    const { leave, back } = branch(dir, "payments");
    await leave();
    moveTime(2);
    await open(dir).useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    const second = await keysOf(store, web, "payments");
    expect(await values(second)).toEqual(NONE);
    await save(second, "second");
    await testDisk.rename(
      join(dir, "initiatives", "payments"),
      join(dir, "initiatives", "checkout"),
    );
    await back();
    expect(await values(await keysOf(store, web, "payments"))).toEqual(
      ALL.map(() => "first"),
    );
    expect(await values(await keysOf(store, web, "checkout"))).toEqual(
      ALL.map(() => "second"),
    );
    expect(saved.size).toBe(6);
  });

  test("are not shared by two projects, and a copied project leaves those of the original", async () => {
    const dir = newWorkspace();
    const { saved, store } = memoryStore();
    const web = await serve(dir);
    await open(dir).useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    await save(await keysOf(store, web, "payments"), "original");

    const other = newWorkspace();
    await open(other).useCases.manageInitiatives.createInitiative({
      title: "Payments",
    });
    const otherWeb = await serve(other);
    expect(await values(await keysOf(store, otherWeb, "payments"))).toEqual(
      NONE,
    );

    const copy = keepInMemory(join(dirname(newWorkspace()), "copy"));
    for (const path of await savedFiles(dir)) {
      await savedFile(copy, path).write(await savedFile(dir, path).text());
    }
    const copyWeb = await serve(copy);
    const copied = await keysOf(store, copyWeb, "payments");
    expect(await values(copied)).toEqual(NONE);
    await copied?.set("models", "copy");
    await open(copy).useCases.manageInitiatives.deleteInitiative("payments");
    expect(await keysOf(store, copyWeb, "payments")).toBeNull();
    expect(saved.size).toBe(3);
    expect(await values(await keysOf(store, web, "payments"))).toEqual(
      ALL.map(() => "original"),
    );
  });
});

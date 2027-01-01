import { afterEach, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertCurrentVersions,
  CORE_DATA_VERSION,
  type GatePlaybook,
  type StoredVersions,
  WorkspaceVersionError,
} from "../src/application/workspace/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { BUN_OPTIONS } from "../src/infrastructure/controller/bun-options.ts";
import { createRunHistory } from "../src/infrastructure/web-server/run-history.ts";
import { createUsageLog } from "../src/infrastructure/web-server/usage-log.ts";
import { localNameOf } from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { testProgram } from "./support/allowed-extensions.ts";
import type { UseCases } from "./support/atelier.ts";
import { runHere, startHere } from "./support/program.ts";
import { openAsSam } from "./support/signed-in.ts";
import {
  closeWebApps,
  startWebAppOfSam,
  webAppFor,
} from "./support/web-app.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const PLAYBOOK = EMBEDDED_PLAYBOOK_BUNDLES[0]?.manifest;
if (!PLAYBOOK) throw new Error("No Playbook");
const PLAYBOOK_VERSION = PLAYBOOK.dataVersion ?? 1;

function open(dir: string) {
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events);
  return { useCases, events };
}

async function folder() {
  const root = await mkdtemp(join(tmpdir(), "atelier-gate-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  return join(root, ".atelier");
}

/** A workspace with an initiative A that has a comment for an agent. */
async function workspace(title = "Payments") {
  const dir = await folder();
  const { useCases } = open(dir);
  const initiative = await useCases.manageInitiatives.createInitiative({
    title,
  });
  await useCases.savePage.upsertPage({
    slug: "spec",
    phase: "discuss",
    title: "Spec",
    summary: "",
    body: "Text",
  });
  await sendComment(useCases);
  return { dir, useCases, a: initiative.id, nameOfA: localNameOf(initiative) };
}

async function sendComment(useCases: UseCases) {
  const comment = await useCases.comments.addComment({
    phase: "discuss",
    target: { kind: "page", id: "spec", label: "Spec" },
    body: "Shorter",
  });
  await useCases.comments.sendQueuedComments();
  return comment;
}

const read = (path: string) => Bun.file(path).json();
const write = (path: string, value: unknown) =>
  Bun.write(path, JSON.stringify(value));
const settingsOf = (dir: string, id: string) =>
  join(dir, "initiatives", id, "initiative.json");

/** Removes the versions in Git, as in a workspace from version 0.2.0. */
async function ageGit(dir: string) {
  await rm(join(dir, "workspace.json"), { force: true });
  for (const id of await readdir(join(dir, "initiatives"))) {
    const { playbookDataVersion: _version, ...settings } = await read(
      settingsOf(dir, id),
    );
    await rm(settingsOf(dir, id));
    await write(join(dir, "initiatives", id, "workspace.json"), {
      id,
      ...settings,
      playbookVersion: "2.0.0",
    });
  }
}
const ageLocal = (dir: string) => rm(join(dir, ".local", "versions.json"));

/** The content of every file, except the lock, which has none. */
async function contentOf(dir: string) {
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  const entries = await Promise.all(
    files
      .filter((f) => f.isFile() && !f.name.startsWith("write.lock"))
      .map(async (f) => {
        const path = join(f.parentPath, f.name);
        return [path.slice(dir.length), await Bun.file(path).text()] as const;
      }),
  );
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
}

function start(dir: string, ...args: readonly string[]) {
  const proc = Bun.spawn(
    [
      process.execPath,
      ...BUN_OPTIONS,
      ...testProgram(...args, "--workspace", dir),
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  cleanups.push(async () => {
    proc.kill();
    await proc.exited;
  });
  return proc;
}

async function cli(dir: string, ...args: readonly string[]) {
  const { out, err, code } = await runHere([...args, "--workspace", dir]);
  return { stdout: out, stderr: err, code };
}

/** What the gate says, or null if the workspace can be used. */
async function gateOf(dir: string): Promise<WorkspaceVersionError | null> {
  try {
    await open(dir).useCases.checkVersions.checkVersions();
    return null;
  } catch (err) {
    if (err instanceof WorkspaceVersionError) return err;
    throw err;
  }
}

/** Renames the settings, and sets the versions as the last section of the prompt says. */
async function setVersions(dir: string, prompt: string) {
  for (const id of await readdir(join(dir, "initiatives"))) {
    const old = join(dir, "initiatives", id, "workspace.json");
    if (!(await Bun.file(old).exists())) continue;
    const { id: _id, playbookVersion: _old, ...settings } = await read(old);
    await write(settingsOf(dir, id), settings);
    await rm(old);
    prompt = prompt.replaceAll(
      `\`initiatives/<new id>/initiative.json\` of "${settings.title}"`,
      `\`initiatives/${id}/initiative.json\``,
    );
  }
  const end = prompt.slice(prompt.indexOf("## At the end"));
  for (const [, file, version] of end.matchAll(
    /- `(initiatives\/[^`]+)`: `(\d+)`/g,
  )) {
    const path = join(dir, file ?? "");
    const settings = await read(path);
    await write(path, { ...settings, playbookDataVersion: Number(version) });
  }
  for (const [, file, json] of end.matchAll(
    /Write this into `([^`]+)`[\s\S]*?```json\n([\s\S]*?)\n```/g,
  )) {
    await Bun.write(join(dir, file ?? ""), json ?? "");
  }
}

describe("an older workspace", () => {
  test("stops everything that opens it, and is not changed", async () => {
    const { dir, a } = await workspace();
    await ageGit(dir);
    await ageLocal(dir);
    const before = await contentOf(dir);
    const results = await Promise.all([
      cli(dir, "serve", "--port", "0"),
      cli(dir, "outline"),
      cli(dir, "outline", "--initiative", a),
      cli(dir, "page", "delete", "--slug", "spec"),
      cli(dir, "init", "--title", "B"),
    ]);
    const { message, prompt } = (await gateOf(dir)) ?? {};
    for (const { stdout, stderr, code } of results) {
      expect({ stdout, stderr: stderr.trim(), code }).toEqual({
        stdout: "",
        stderr: message ?? "",
        code: 1,
      });
    }
    // It can be copied in one piece.
    expect(message?.split(/\n?─+\n?/)[1]).toBe(prompt ?? "");
    expect(await contentOf(dir)).toEqual(before);

    await setVersions(dir, prompt ?? "");
    expect(await gateOf(dir)).toBeNull();
    await webAppFor(dir);
    const after = await cli(dir, "page", "get", "spec", "--initiative", a);
    expect(after.stdout).toContain("Text");

    // A listener reads no files, so the web app tells it, as after a switch to another branch.
    await ageLocal(dir);
    const listened = await cli(
      dir,
      ...["listen", "--agent", "t", "--initiative", a, "--once"],
    );
    expect([listened.code, listened.stdout]).toEqual([1, ""]);
    expect(listened.stderr).toContain("older version of Atelier");
  }, 20_000);

  test("says what the login needs, and keeps the drift from before", async () => {
    const { dir, a } = await workspace();
    await write(join(dir, "workspace.json"), { coreDataVersion: 8 });
    const versions = join(dir, ".local", "versions.json");
    const text = await Bun.file(versions).text();
    await Bun.write(
      versions,
      text.replaceAll(/"coreDataVersion": \d+/g, '"coreDataVersion": 8'),
    );
    const prompt = (await gateOf(dir))?.prompt ?? "";
    for (const part of [
      '"beforeLogin": true',
      "ask the user to allow it until the upgrade is done",
      "Ask the user whether you may start it",
      "atelier auth request --workspace",
      "whether to trust the skills and MCP servers",
      'starts with "Edit"',
      "List what is drifted now",
      "atelier reconcile --initiative <id>",
    ]) {
      expect(prompt).toContain(part);
    }
    expect(prompt).toContain(a);
  });

  test("moves legacy results only for the Playbook that defines their records", async () => {
    const { dir, a } = await workspace();
    const settings = settingsOf(dir, a);
    await write(settings, {
      ...(await read(settings)),
      playbookDataVersion: 5,
    });
    await write(join(dir, "workspace.json"), { coreDataVersion: 7 });

    const prompt = (await gateOf(dir))?.prompt ?? "";
    expect(prompt).toContain("records/measures/<id>.json");
    expect(prompt).toContain("records/assessment/default.json");
    expect(prompt).toContain("artifacts.assessment.summary");
    expect(prompt).toContain("leave those files intact");
    expect(await gateOf(dir)).toMatchObject({ prompt });
  });

  test("gets only the instructions for the versions after its own", async () => {
    const { dir } = await workspace();
    for (let version = 1; version < CORE_DATA_VERSION; version++) {
      await write(join(dir, "workspace.json"), { coreDataVersion: version });
      const prompt = (await gateOf(dir))?.prompt ?? "";
      const named = [...prompt.matchAll(/^Version (\d+):$/gm)].map(([, v]) =>
        Number(v),
      );
      expect(Math.min(...named)).toBe(version + 1);
      expect(Math.max(...named)).toBe(CORE_DATA_VERSION);
    }
  });

  test("cannot be written by a service that nobody asked first", async () => {
    const { dir, a } = await workspace();
    await ageGit(dir);
    const before = await contentOf(dir);
    const repo = new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES);
    const page = {
      slug: "x",
      phase: "discuss",
      pageType: "note",
      order: 1,
      title: "X",
      summary: "",
      body: "",
      updatedAt: "",
    };
    for (const save of [
      () => repo.savePage(page),
      () => repo.deletePage("spec"),
      () => repo.saveSignals([]),
      () => repo.openInitiative("x"),
      () => repo.deleteInitiative(a),
      () => repo.runExclusive(async () => {}),
    ]) {
      await expect(save()).rejects.toThrow("older version");
    }
    expect(await contentOf(dir)).toEqual(before);
  });

  test("from before 0.2.0 is not taken for a new one", async () => {
    const dir = await folder();
    // Early versions saved the only initiative there.
    await write(join(dir, "workspace.json"), { id: "ws-1", title: "Old" });
    expect((await gateOf(dir))?.prompt).toContain("older than 0.2.0");
  });
});

test("a newer workspace asks for a newer Atelier, without a prompt", async () => {
  const { dir, a } = await workspace();
  const settings = await read(settingsOf(dir, a));
  for (const make of [
    () => write(join(dir, "workspace.json"), { coreDataVersion: 99 }),
    () => write(settingsOf(dir, a), { ...settings, playbookDataVersion: 99 }),
  ]) {
    await make();
    const problem = await gateOf(dir);
    expect(problem?.message).toContain("Update Atelier");
    expect(problem?.prompt).toBeUndefined();
    await write(join(dir, "workspace.json"), {
      coreDataVersion: CORE_DATA_VERSION,
    });
  }
});

describe("data in Git and on this machine", () => {
  test("a clone opens, and its local data gets the versions", async () => {
    const { dir, nameOfA } = await workspace();
    await rm(join(dir, ".local"), { recursive: true });
    // Atelier and a listener create these before there is any data.
    await write(join(dir, ".local", "agents", "external.json"), []);
    await Bun.write(join(dir, ".local", ".gitignore"), "*\n");
    await webAppFor(dir);
    const { code } = await cli(
      dir,
      "initiative",
      "update",
      "--title",
      "Payments",
    );
    expect(code).toBe(0);
    expect(await read(join(dir, ".local", "versions.json"))).toEqual({
      coreDataVersion: CORE_DATA_VERSION,
      initiatives: {
        [nameOfA]: {
          coreDataVersion: CORE_DATA_VERSION,
          playbookDataVersion: PLAYBOOK_VERSION,
        },
      },
    });
  });

  test("an initiative that arrives through Git opens next to others", async () => {
    const { dir, nameOfA } = await workspace();
    const other = await workspace("Billing");
    await cp(
      join(other.dir, "initiatives", other.a),
      join(dir, "initiatives", other.a),
      { recursive: true },
    );
    expect(await gateOf(dir)).toBeNull();
    const { useCases } = open(dir);
    await useCases.contentChanges.inInitiative(other.a, () =>
      sendComment(useCases),
    );
    const { initiatives } = await read(join(dir, ".local", "versions.json"));
    expect(Object.keys(initiatives).sort()).toEqual(
      [nameOfA, other.nameOfA].sort(),
    );
    expect(await gateOf(dir)).toBeNull();
  });

  test("only the data in Git is old", async () => {
    const { dir } = await workspace();
    await ageGit(dir);
    const local = await contentOf(join(dir, ".local"));
    const { prompt = "" } = (await gateOf(dir)) ?? {};
    expect(prompt).toContain("`.local/` is current. Do not change it.");
    expect(prompt).toContain("data in Git\n");
    expect(prompt).not.toContain("on this machine\n\n");
    expect(prompt).not.toContain("Write this into `.local/");
    await setVersions(dir, prompt);
    expect(await gateOf(dir)).toBeNull();
    expect(await contentOf(join(dir, ".local"))).toEqual(local);
  });

  test("only the data on this machine is old", async () => {
    const { dir } = await workspace();
    await ageLocal(dir);
    const { prompt = "" } = (await gateOf(dir)) ?? {};
    expect(prompt).toContain("Git: the data is current. Do not change it.");
    expect(prompt).toContain("git worktree add");
    expect(prompt).not.toContain(": data in Git");
    expect(prompt).not.toContain("playbookDataVersion` in these files");
    await setVersions(dir, prompt);
    expect(await gateOf(dir)).toBeNull();
    expect(
      (await open(dir).useCases.readSnapshot.getSnapshot()).signals,
    ).toHaveLength(1);
  });
});

describe("an initiative that is only on another branch", () => {
  /** B is on another branch, and has work, an inbox, costs, and a conversation here. */
  async function away() {
    const { dir, useCases, a } = await workspace();
    const initiative = await useCases.manageInitiatives.createInitiative({
      title: "Billing",
    });
    const b = initiative.id;
    const nameOfB = localNameOf(initiative);
    const comment = await sendComment(useCases);
    await useCases.contentChanges.inInitiative(b, async () => {
      await useCases.manageRoles.savePersonalSettings("hyperagentic.editor", {
        model: "m",
      });
    });
    await createUsageLog(dir).add(nameOfB, {
      at: new Date().toISOString(),
      roleId: "hyperagentic.editor",
      instanceId: "editor-1",
      model: "m",
      input: 1,
      cached: 0,
      cacheWrite: 0,
      output: 1,
      cost: 2,
    });
    await createRunHistory(dir).add(nameOfB, "run-1", []);
    const folderOfB = join(dir, "initiatives", b);
    const elsewhere = join(dir, "..", b);
    return {
      dir,
      a,
      b,
      comment,
      leave: () => rename(folderOfB, elsewhere),
      back: () => rename(elsewhere, folderOfB),
      /** From the file, because nobody sees it while B is away. */
      signalOfB: async () =>
        (
          (await read(join(dir, ".local", "signals.json"))) as {
            readonly initiative: string;
            readonly tasks: readonly { readonly status: string }[];
          }[]
        ).find((s) => s.initiative === nameOfB),
    };
  }

  test("keeps its open work, and nobody gets it", async () => {
    const { dir, b, comment, leave, back, signalOfB } = await away();
    await leave();
    const { useCases } = open(dir);
    const claimed = await useCases.claimTasks.claimNext();
    expect(claimed?.signal.initiativeId).not.toBe(b);
    expect(await useCases.claimTasks.claimNext()).toBeNull();
    await useCases.manageInitiatives.updateInitiative({ title: "A2" });
    expect((await signalOfB())?.tasks[0]?.status).toBe("ready");
    await back();
    await useCases.contentChanges.inInitiative(b, () =>
      useCases.comments.deleteComment(comment.id),
    );
    expect((await signalOfB())?.tasks[0]?.status).toBe("closed");
  });

  test("is upgraded when it is back, together with its local data", async () => {
    const { dir, a, b, leave, back, signalOfB } = await away();
    await ageGit(dir);
    await ageLocal(dir);
    await leave();
    const first = (await gateOf(dir))?.prompt ?? "";
    expect(first).toContain(a);
    expect(first).not.toContain(b);
    const before = await contentOf(join(dir, ".local", "agents"));
    await setVersions(dir, first);
    expect(await gateOf(dir)).toBeNull();
    // The upgraded workspace is used before the other branch is.
    await open(dir).useCases.manageInitiatives.updateInitiative({
      title: "A2",
    });

    await back();
    const second = (await gateOf(dir))?.prompt ?? "";
    expect(second).toContain(`only the data of "Billing" (\`${b}\`) is old`);
    expect(second).toContain("Core: data of single initiatives");
    expect(second).not.toContain("Core: shared data");
    await setVersions(dir, second);
    expect(await gateOf(dir)).toBeNull();
    expect(await contentOf(join(dir, ".local", "agents"))).toEqual(before);
    expect((await signalOfB())?.tasks[0]?.status).toBe("ready");
  });
});

test("a branch that is not upgraded stops programs that run", async () => {
  const { dir, a } = await workspace();
  const { useCases, events } = open(dir);
  const { claimId } = (await useCases.claimTasks.claimNext())?.signal ?? {};
  await useCases.claimTasks.release(
    (await useCases.readSnapshot.getSnapshot()).signals[0]?.id ?? "",
    claimId,
  );
  // Another agent has it, so that the listener waits.
  await useCases.claimTasks.claimNext();
  const { server, close, fetch } = await startWebAppOfSam({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  cleanups.push(close);
  const url = `http://localhost:${server.port}/api`;
  const listener = startHere([
    ...["listen", "--agent", "t", "--initiative", a],
    ...["--workspace", dir],
  ]);
  cleanups.push(listener.stop);
  const controller = start(
    dir,
    "controller",
    "--initiative",
    a,
    "--port",
    `${server.port}`,
  );
  const runs = async () => {
    const { agents } = (await (
      await fetch(`${url}/initiatives/${a}`)
    ).json()) as {
      readonly agents: { readonly external: readonly unknown[] };
    };
    const active = await useCases.manageInstances.getActiveAgents();
    return agents.external.length > 0 && active[a] !== undefined;
  };
  for (const end = Date.now() + 10_000; !(await runs()); ) {
    if (Date.now() > end) throw new Error("They did not start");
    await Bun.sleep(2);
  }

  const heard: string[] = [];
  events.subscribe((e) => heard.push(e.type));
  await ageGit(dir);
  const { message = "", prompt = "" } = (await gateOf(dir)) ?? {};
  // They can stop at the first old file, and then the instructions after it are shorter.
  const [reason = ""] = message.split("\n");
  expect(reason).toContain("saved by an older version");
  expect(await listener.ended).toBe(1);
  expect(listener.err()).toContain(reason);
  expect(await controller.exited).toBe(1);
  expect(await new Response(controller.stderr).text()).toContain(reason);

  const git = await contentOf(join(dir, "initiatives"));
  const refused = await fetch(`${url}/initiatives/${a}/pages`, {
    method: "POST",
    body: JSON.stringify({
      slug: "new",
      phase: "discuss",
      title: "New",
      summary: "",
      body: "",
    }),
  });
  expect(refused.status).toBe(503);
  expect(await refused.json()).toMatchObject({ versionsDiffer: true, prompt });
  expect((await fetch(`${url}/initiatives`)).status).toBe(503);
  // Open tabs load again, and then they get this answer.
  while (!heard.includes("workspace-updated")) await Bun.sleep(2);
  expect(await contentOf(join(dir, "initiatives"))).toEqual(git);
  expect(await Bun.file(join(dir, "workspace.json")).exists()).toBe(false);

  await setVersions(dir, prompt);
  expect((await fetch(`${url}/initiatives/${a}`)).status).toBe(200);
}, 30_000);

describe("Playbooks", () => {
  const CURRENT: StoredVersions = {
    dir: "/w",
    coreDataVersion: CORE_DATA_VERSION,
    isNew: false,
    initiatives: [],
    local: { isNew: true },
  };
  const initiative = (id: string, playbookId: string, version?: number) => ({
    id,
    localName: `${id}-20261219T185606388Z`,
    title: id.toUpperCase(),
    file: `initiatives/${id}/initiative.json`,
    playbookId,
    ...(version ? { playbookDataVersion: version } : {}),
    hasLocalData: false,
  });
  const promptOf = (
    stored: StoredVersions,
    playbooks: readonly GatePlaybook[],
  ) => {
    try {
      assertCurrentVersions(stored, playbooks);
      return null;
    } catch (err) {
      return err instanceof WorkspaceVersionError ? err.prompt : err;
    }
  };
  const rfc: GatePlaybook = {
    id: "rfc",
    name: "RFC",
    dataVersion: 3,
    earlierIds: ["old-rfc"],
    upgrades: [
      { to: 3, git: "Third" },
      { to: 2, git: "Second", local: "Second, local" },
    ],
  };

  test("one prompt has the instructions of all versions in their order", () => {
    const stored = {
      ...CURRENT,
      initiatives: [
        initiative("a", PLAYBOOK.id, PLAYBOOK_VERSION),
        initiative("b", "rfc"),
        initiative("c", "old-rfc", 2),
      ],
    };
    const prompt = String(promptOf(stored, [PLAYBOOK, rfc]));
    expect(prompt.indexOf("Second")).toBeGreaterThan(0);
    expect(prompt.indexOf("Third")).toBeGreaterThan(prompt.indexOf("Second"));
    expect(prompt).toContain('This only applies to "B" (`b`), "C" (`c`).');
    expect(prompt).not.toContain("Second, local");
    expect(prompt).not.toContain('"A" (`a`)');
  });

  test("newer data next to an older initiative asks for a newer Atelier", () => {
    // A merge can bring back an initiative with its old file.
    const old = { ...initiative("a", PLAYBOOK.id), hasOldFile: true };
    const stored = {
      ...CURRENT,
      coreDataVersion: CORE_DATA_VERSION + 1,
      initiatives: [old],
    };
    expect(() => assertCurrentVersions(stored, [PLAYBOOK])).toThrow(
      "saved by a newer version",
    );
    expect(promptOf(stored, [PLAYBOOK])).toBeUndefined();
    expect(promptOf({ ...CURRENT, initiatives: [old] }, [PLAYBOOK])).toContain(
      "## Before you change anything",
    );
  });

  test("the changes of Core already name the later id of a Playbook", () => {
    const stored = {
      dir: "/w",
      isNew: false,
      initiatives: [
        { ...initiative("a", "hyperagentic-software"), hasLocalData: true },
        initiative("b", "rfc", 3),
      ],
      local: { isNew: false },
    };
    const prompt = String(promptOf(stored, [PLAYBOOK, rfc]));
    const ids = prompt.indexOf('`hyperagentic` for "A" (`a`), `rfc` for "B"');
    expect(ids).toBeGreaterThan(0);
    const placeholders = prompt.indexOf("A placeholder in a page now has");
    expect(placeholders).toBeGreaterThan(ids);
    // The Playbook has its turn after Core, so it finds the agent under its new name.
    const chosen = prompt.indexOf("Its field `agent` becomes");
    const renamed = prompt.indexOf("fields `agent` and `chosenAgent`");
    expect(chosen).toBeGreaterThan(0);
    expect(renamed).toBeGreaterThan(chosen);
    expect(prompt).toContain("A task with the action `migrate`");
  });

  test("a Playbook without a version never asks for an upgrade", () => {
    const stored = { ...CURRENT, initiatives: [initiative("a", "plain")] };
    expect(promptOf(stored, [{ id: "plain", name: "Plain" }])).toBeNull();
  });

  /** Changes the Playbook of A to one from the extension `x`. */
  async function withExtension(files: Readonly<Record<string, string>>) {
    const { dir, a, nameOfA } = await workspace();
    await mkdir(join(dir, "extensions", "x"), { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      await Bun.write(join(dir, "extensions", "x", name), text);
    }
    const settings = await read(settingsOf(dir, a));
    await write(settingsOf(dir, a), {
      ...settings,
      playbookId: "x",
      playbookDataVersion: 1,
    });
    const versions = join(dir, ".local", "versions.json");
    const local = await read(versions);
    local.initiatives[nameOfA].playbookDataVersion = 1;
    await write(versions, local);
    return { dir, a };
  }

  test("one that is only a playbook.yaml can ask for an upgrade", async () => {
    const { dir } = await withExtension({
      "playbook.yaml":
        "id: x\nname: X\ndataVersion: 2\nupgrades:\n  - to: 2\n    git: |\n      Rename the file.\n",
    });
    const { code, stderr } = await cli(dir, "outline");
    expect(code).toBe(1);
    expect(stderr).toContain('## Playbook "X": data in Git');
    expect(stderr).toContain("Rename the file.");
  });

  test("one that cannot be loaded does not hide the prompt of Core", async () => {
    const { dir } = await withExtension({
      "server.js": 'throw new Error("agents is not there any more");',
    });
    // While the versions match, only its work waits.
    await webAppFor(dir);
    expect((await cli(dir, "outline")).code).toBe(0);
    await ageGit(dir);
    const { code, stderr } = await cli(dir, "outline");
    expect(code).toBe(1);
    expect(stderr).toContain("## Extensions");
    expect(stderr).toContain('The Playbook of "Payments"');
  });
});

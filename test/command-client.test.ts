/** Commands are clients of the server of their workspace: what they send, and when they stop. */
import { afterEach, describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { captureAtelierCode } from "../src/infrastructure/shared/code-version.ts";
import { serverAddressFile } from "../src/infrastructure/shared/server.ts";
import { shellQuote } from "../src/infrastructure/shared/shell-quote.ts";
import { allowExtensions } from "./support/allowed-extensions.ts";
import { testDisk } from "./support/memory-disk.ts";
import { runHere, startHere } from "./support/program.ts";
import { closeServers, serverFor } from "./support/server.ts";
import { openAsSam, signInTo } from "./support/signed-in.ts";
import { testTimers } from "./support/timers.ts";
import { until } from "./support/turns.ts";
import {
  newWorkspace,
  contentOf as savedContentOf,
  savedFile,
} from "./support/workspace.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await closeServers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function run(
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) {
  return runHere(args, { cwd: join(import.meta.dir, ".."), ...options });
}

const command = (dir: string, ...args: readonly string[]) =>
  run([...args, "--workspace", dir]);

function open(dir: string, origin: "browser" | "cli" = "cli") {
  return openAsSam(dir, new InMemoryEventBus(), { origin });
}

async function workspace() {
  const dir = newWorkspace();
  const useCases = open(dir);
  const { id } = await useCases.manageInitiatives.createInitiative({
    title: "Login",
  });
  await useCases.savePage.upsertPage({
    slug: "spec",
    phase: "discuss",
    title: "Spec",
    summary: "",
    body: "Expires after 15 minutes.",
  });
  return { dir, id, useCases };
}

/** Every file of the workspace, apart from what says that a server runs. */
const contentOf = async (dir: string) =>
  Object.fromEntries(
    Object.entries(await savedContentOf(dir)).filter(
      ([path]) => !/^\.local\/server|^extensions/.test(path),
    ),
  );

const PATCH = ["page", "patch", "spec", "--find", "15", "--replace", "10"];

/** Commands of each kind that need the server. */
const NEEDING_IT = [
  PATCH,
  ["outline"],
  ["initiative", "create", "--title", "Other"],
  ["signal", "release", "sig-1"],
  ["finish", "task-1", "--claim", "c", "--as", "done", "--summary", "s"],
  ["hyperagentic", "record", "list", "decisions"],
  ["hyperagentic", "--help"],
  ["--skill"],
];

test("a --json file that is not there is named, and nothing changes", async () => {
  const { dir } = await workspace();
  await serverFor(dir);
  const before = await contentOf(dir);
  const { out, err, code } = await command(
    dir,
    ...["page", "patch", "spec", "--json", "no-such-file.json"],
  );
  expect([code, out]).toEqual([1, ""]);
  expect(err).toContain('There is no file "no-such-file.json" for --json.');
  expect(await contentOf(dir)).toEqual(before);
});

test("the controller says how to start the server, on the port that it was given", async () => {
  const { dir, id } = await workspace();
  const timers = testTimers();
  const controller = startHere(
    [
      ...["controller", "--initiative", id, "--workspace", dir],
      ...["--port", "1"],
    ],
    { timers },
  );
  cleanups.push(async () => controller.stop());
  // Nothing at first, because the two can start at the same time.
  await timers.moveOn(900);
  expect(controller.out()).toBe("");
  await until("the hint", async () => {
    await timers.moveOn(250);
    return controller.out().includes("Waiting");
  });
  expect(controller.out()).toContain(
    `atelier serve --workspace ${shellQuote(dir)} --port 1\n`,
  );
});

describe("without a server", () => {
  test("a command stops, says how to start one, and changes nothing", async () => {
    const { dir } = await workspace();
    const before = await contentOf(dir);
    for (const args of [...NEEDING_IT, ["init", "--title", "Second"]]) {
      const { out, err, code } = await command(dir, ...args);
      expect([args, code, out]).toEqual([args, 1, ""]);
      expect(err).toContain(`atelier serve --workspace ${shellQuote(dir)}`);
      expect(err).toContain("sandbox");
      expect(err).toContain("port 4173");
      expect(err).toContain("Never start a second server");
    }
    expect(await contentOf(dir)).toEqual(before);
  });

  test("`init` creates the workspace, and what reads none works", async () => {
    const dir = newWorkspace();
    for (const args of [
      ["--version"],
      ["--help"],
      ["--skill"],
      ["page", "--help"],
    ]) {
      expect([args, (await run(args)).code]).toEqual([args, 0]);
    }
    const created = await command(dir, "init", "--title", "Login");
    expect([created.code, created.err]).toEqual([0, ""]);
    expect((await command(dir, "init", "--title", "Two")).err).toContain(
      "atelier serve",
    );
    expect(await open(dir).manageInitiatives.listInitiatives()).toHaveLength(1);
  });

  test("`init` also works through a server, and only once", async () => {
    const dir = newWorkspace();
    await serverFor(dir);
    expect((await command(dir, "init", "--title", "Login")).code).toBe(0);
    const again = await command(dir, "init", "--title", "Two");
    expect(again.code).toBe(1);
    expect(again.err).toContain("has an initiative already");
    expect(await open(dir).manageInitiatives.listInitiatives()).toHaveLength(1);
  });

  test("no command runs the code of an extension", async () => {
    const dir = newWorkspace();
    await savedFile(dir, "extensions", "rfc", "server.ts").write(
      `globalThis.ranExtension = true;
export const playbookBundle = { manifest: { id: "rfc", name: "RFC", dataVersion: 3, phases: [{ id: "draft", name: "Draft", order: 1 }], pageTypes: [] } };`,
    );

    const refused = await command(
      dir,
      ...["init", "--title", "A", "--playbook", "rfc"],
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("atelier serve");
    expect(refused.err).toContain("create the initiative there");
    expect(await open(dir).manageInitiatives.listInitiatives()).toEqual([]);

    const created = await command(dir, "init", "--title", "A");
    expect([created.code, created.err]).toEqual([0, ""]);
    expect((await command(dir, "recovery", "activate")).code).toBe(0);

    // Nobody knows the version of this Playbook without its code, so only that of Core counts.
    const [initiative] = await open(dir).manageInitiatives.listInitiatives();
    const settings = savedFile(
      dir,
      ...["initiatives", initiative?.id ?? "", "initiative.json"],
    );
    await settings.write(
      JSON.stringify({ ...(await settings.json()), playbookId: "rfc" }),
    );
    for (const args of [["outline"], ["--skill"]]) {
      const { err, code } = await command(dir, ...args);
      expect([args, code]).toEqual([args, 1]);
      expect(err).toContain("Cannot connect to the Atelier server");
    }
    expect((await command(dir, "recovery", "activate")).code).toBe(0);
    expect(globalThis).not.toHaveProperty("ranExtension");
  });

  test("a command prints the upgrade prompt or the read error itself", async () => {
    const { dir, id } = await workspace();
    const versions = savedFile(dir, "workspace.json");
    await versions.write('{"coreDataVersion": 2}');
    const before = await contentOf(dir);
    const old = await command(dir, "outline");
    expect(old.code).toBe(1);
    expect(old.err).toContain("saved by an older version of Atelier");
    expect(await contentOf(dir)).toEqual(before);

    await versions.write('{"coreDataVersion": 999}');
    expect((await command(dir, "outline")).err).toContain("newer version");

    await testDisk.unlink(join(dir, "workspace.json"));
    await savedFile(dir, "initiatives", id, "initiative.json").write("{");
    const broken = await command(dir, "outline");
    expect(broken.code).toBe(1);
    expect(broken.err).not.toContain("atelier serve");
    expect(broken.err).toContain("JSON");
  });
});

/**
 * Stands for a server with other code, or one that stops answering. It counts the commands
 * that reach it.
 */
async function fakeServer(
  dir: string,
  status: Record<string, unknown>,
  answer: (server: Bun.Server<unknown>) => Response | Promise<Response> = () =>
    Response.json({ stdout: "ran\n", stderr: "", failed: false }),
) {
  const { access } = await signInTo(dir);
  let commands = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request, self) => {
      if (request.method === "GET") {
        const address = self.url.origin;
        const nonce = new URL(request.url).searchParams.get("nonce") ?? "";
        const proof = await access.proveServer.prove({ nonce, address }, [
          address,
        ]);
        return Response.json({ ...status, proof: { address, ...proof } });
      }
      commands++;
      return answer(self);
    },
  });
  cleanups.push(() => server.stop(true));
  await testDisk.write(
    serverAddressFile(dir),
    JSON.stringify({ url: server.url.origin }),
  );
  return { commands: () => commands };
}

function statusOf(dir: string, change: Record<string, unknown> = {}) {
  const { folder, version, files } = captureAtelierCode();
  return {
    workspace: dir,
    code: { folder, version, files, changed: false, ...change },
    commandSession: "session",
  };
}

describe("a server with other code", () => {
  const { files } = captureAtelierCode();
  test.each([
    [
      "an older release",
      { version: "0.0.1" },
      "The Atelier server runs older code",
    ],
    ["changed code", { changed: true }, "The Atelier server runs older code"],
    ["a newer release", { version: "99.0.0" }, "This command runs older code"],
    [
      "another copy of the same release",
      { files: { ...files, "src/cli.ts": "0" } },
      "run different copies of Atelier",
    ],
  ])(
    "%s stops the command before it sends anything",
    async (_, change, text) => {
      const { dir } = await workspace();
      const before = await contentOf(dir);
      const fake = await fakeServer(dir, statusOf(dir, change));
      const { code, err } = await command(dir, ...PATCH);
      expect(code).toBe(1);
      expect(err).toContain(text);
      expect(err).toContain("Nothing was changed");
      expect(fake.commands()).toBe(0);
      expect(await contentOf(dir)).toEqual(before);
    },
  );

  test("one from before commands went through it is to be restarted", async () => {
    const { dir } = await workspace();
    const { commandSession: _, ...status } = statusOf(dir);
    const fake = await fakeServer(dir, status);
    const { code, err } = await command(dir, ...PATCH);
    expect(code).toBe(1);
    expect(err).toContain("earlier version");
    expect(err).toContain("Restart it");
    expect(fake.commands()).toBe(0);
  });

  test("one of another workspace is not used", async () => {
    const { dir } = await workspace();
    const other = await workspace();
    const web = await serverFor(other.dir);
    await signInTo(dir);
    await testDisk.write(
      serverAddressFile(dir),
      JSON.stringify({ url: web.server.url.origin }),
    );
    const before = await contentOf(other.dir);
    const { code, err } = await command(dir, ...PATCH);
    expect(code).toBe(1);
    expect(err).toContain("Cannot connect to the Atelier server");
    expect(await contentOf(other.dir)).toEqual(before);
  });
});

test("after a broken connection, a command does not know whether it saved, and does not try again", async () => {
  const { dir } = await workspace();
  const fake = await fakeServer(dir, statusOf(dir), (server) => {
    void server.stop(true);
    return new Promise<Response>(() => {});
  });
  const { code, out, err } = await command(dir, ...PATCH);
  expect([code, out]).toEqual([1, ""]);
  expect(err).toContain("does not know whether it saved");
  expect(fake.commands()).toBe(1);
});

test("a command reaches the server although a proxy is set", async () => {
  const { dir } = await workspace();
  await serverFor(dir);
  const proxy = "http://127.0.0.1:1";
  const { code, err } = await run(["outline", "--workspace", dir], {
    env: { HTTP_PROXY: proxy, http_proxy: proxy, NO_PROXY: "", no_proxy: "" },
  });
  expect([code, err]).toEqual([0, ""]);
});

test("a command reads the file of `--json` from its own folder, and the server reads none", async () => {
  const { dir, useCases } = await workspace();
  const web = await serverFor(dir);
  const folder = dirname(newWorkspace());
  await testDisk.makeFolder(folder);
  await testDisk.write(
    join(folder, "question.json"),
    '{"title": "How long does a session last?"}',
  );
  await testDisk.write(
    join(folder, "hunks.json"),
    '[{"find":"15","replace":"20"}]',
  );
  const here = { cwd: folder };
  for (const args of [
    ["hyperagentic", "record", "upsert", "questions", "--id", "q1", "--json"],
    ["hyperagentic", "record", "upsert", "questions", "--id", "q2", "--json"],
  ]) {
    const saved = await run(
      [...args, "question.json", "--workspace", dir],
      here,
    );
    expect([saved.code, saved.err]).toEqual([0, ""]);
  }
  const patched = await run(
    ["page", "patch", "spec", "--json=hunks.json", "-w", dir],
    here,
  );
  expect([patched.code, patched.err]).toEqual([0, ""]);
  expect((await useCases.readContent.getPage("spec"))?.body).toBe(
    "Expires after 20 minutes.",
  );

  // Sent as it is, a path stays text, also one that the server could read.
  const status = (await (await web.fetch("/api/server")).json()) as {
    commandSession: string;
  };
  const before = await contentOf(dir);
  const send = async (session: string, argv: readonly string[]) =>
    (await (
      await web.fetch("/api/command", {
        method: "POST",
        body: JSON.stringify({ session, argv, workspace: dir }),
      })
    ).json()) as { error?: string };
  const path = join(folder, "hunks.json");
  const direct = await send(status.commandSession, [
    ...["page", "patch", "spec", "--json", path],
  ]);
  expect(direct.error).toContain("JSON");
  // A command for an earlier run of the server is not run either.
  expect((await send("earlier", PATCH)).error).toContain("No changes");
  expect(await contentOf(dir)).toEqual(before);
});

test("a command cannot accept a decision or answer a question as the user", async () => {
  const { dir, useCases } = await workspace();
  await serverFor(dir);
  const upsert = (collection: string, id: string, data: object) =>
    command(
      dir,
      ...["hyperagentic", "record", "upsert", collection, "--id", id],
      ...["--json", JSON.stringify(data)],
    );
  const decision = { title: "Expiry", verdict: "15 minutes." };
  const accepted = await upsert("decisions", "expiry", {
    ...decision,
    status: "accepted",
    approval: { kind: "button" },
  });
  expect(accepted.code).toBe(1);
  expect(accepted.err).toContain("with a button in the browser");
  expect(
    await useCases.readContent.getRecord("decisions", "expiry"),
  ).toBeNull();

  const answer = {
    selectedOptionIds: [],
    freeText: "Yes",
    answeredAt: new Date().toISOString(),
    answeredIn: "browser",
  };
  const saved = await upsert("questions", "q1", {
    title: "Is it 15 minutes?",
    status: "answered",
    answer,
    askedIn: "browser",
  });
  expect([saved.code, saved.err]).toEqual([0, ""]);
  const question = await useCases.readContent.getRecord("questions", "q1");
  expect(question?.data).toMatchObject({
    askedIn: "cli",
    answer: { answeredIn: "cli" },
  });
});

test("`--initiative` is checked as before", async () => {
  const { dir, id } = await workspace();
  const useCases = open(dir, "browser");
  await useCases.comments.addComment({
    phase: "discuss",
    target: { kind: "page", id: "spec", label: "Spec" },
    body: "Use 10",
  });
  await useCases.comments.sendQueuedComments();
  await useCases.claimTasks.claimNext();
  await useCases.manageInitiatives.createInitiative({ title: "Other" });
  await serverFor(dir);
  const forgotten = await command(dir, ...PATCH);
  expect(forgotten.code).toBe(1);
  expect(forgotten.err).toContain("Add --initiative <id>");
  expect((await command(dir, ...PATCH, "--initiative", id)).code).toBe(0);
  expect(
    (await command(dir, "initiative", "list", "--initiative", id)).err,
  ).toContain("does not take --initiative");
});

const EXTENSION = `export const operations = [{
  name: "say", description: "Says.", input: {}, output: {},
  run: async () => ({ checked: [], conflicts: [] }),
}];`;

describe("an extension", () => {
  test.each([
    ["was changed", "server.js", `${EXTENSION}\n// 2`],
    ["imports something that changed", "helper.js", "export const more = 2;"],
  ])(
    "that %s stops every command until the server restarts",
    async (_, file, text) => {
      const { dir, useCases } = await workspace();
      const code = (name: string) =>
        savedFile(dir, "extensions", "words", name);
      await code("helper.js").write("export const more = 1;");
      await code("server.js").write(`import "./helper.js";\n${EXTENSION}`);
      await useCases.sendSignal.send({
        tasks: [{ action: "comment", message: "Fix this" }],
      });
      const work = await useCases.claimTasks.claimNext();
      if (!work) throw new Error("Nothing to claim");
      await serverFor(dir);
      expect((await command(dir, "words", "say")).code).toBe(0);

      await code(file).write(text);
      const before = await contentOf(dir);
      const task = work.tasks[0]?.id ?? "";
      const claim = ["--claim", work.claimId];
      for (const args of [
        PATCH,
        ["outline"],
        ["words", "say"],
        ["finish", task, ...claim, "--as", "done", "--summary", "Done"],
        ["signal", "finish", work.signal.id, ...claim, "--summary", "Done"],
        ["signal", "renew", work.signal.id, ...claim],
        ["signal", "release", work.signal.id, ...claim],
      ]) {
        const { code, err } = await command(dir, ...args);
        expect([args, code]).toEqual([args, 1]);
        expect(err).toContain("Restart it with: atelier serve --workspace");
      }
      expect(await contentOf(dir)).toEqual(before);
    },
    30_000,
  );

  test("without server code, and its templates, are read again", async () => {
    const { dir } = await workspace();
    await serverFor(dir);
    const notes = (...path: readonly string[]) =>
      savedFile(dir, "extensions", "notes", ...path);
    const describe = (name: string) =>
      notes("playbook.yaml").write(
        `name: ${name}\nextendsPlaybookId: hyperagentic\n`,
      );
    await describe("Notes");
    expect((await command(dir, "notes", "--help")).out).toContain("Notes");
    await describe("Minutes");
    await notes("templates", "daily.yaml").write(
      "id: daily\nname: Daily\nphase: discuss\nslug: daily\ntitle: Daily\nsummary: s\nbody: b\n",
    );
    const listed = await command(dir, "notes", "template", "list");
    expect([listed.code, listed.err]).toEqual([0, ""]);
    expect(listed.out).toContain("daily");
    expect((await command(dir, "notes", "--help")).out).toContain("Minutes");
  });

  test("that `atelier serve` could not load is named by each command", async () => {
    const { dir } = await workspace();
    const code = savedFile(dir, "extensions", "broken", "server.js");
    await code.write('throw new Error("a part is missing");');
    await allowExtensions(dir);
    await serverFor(dir);
    const listed = await command(dir, "outline");
    expect(listed.code).toBe(0);
    expect(listed.err).toContain(
      'extension "broken" was not loaded: a part is missing',
    );
    // Fixing it is a change of the code, so the server has to restart.
    await code.write(EXTENSION);
    expect((await command(dir, "outline")).err).toContain("Restart it");
  });
});

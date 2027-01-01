/** Commands are clients of the web app of their workspace: what they send, and when they stop. */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { BUN_OPTIONS } from "../src/infrastructure/controller/bun-options.ts";
import { captureAtelierCode } from "../src/infrastructure/shared/code-version.ts";
import { webAppAddressFile } from "../src/infrastructure/shared/web-app.ts";
import { until } from "./support/agent-harness.ts";
import { allowExtensions, testProgram } from "./support/allowed-extensions.ts";
import { openAsSam, signInTo } from "./support/signed-in.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function temporaryFolder() {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "atelier-command-")));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function program(
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) {
  const child = Bun.spawn(
    [process.execPath, ...BUN_OPTIONS, ...testProgram(...args)],
    {
      cwd: options.cwd ?? join(import.meta.dir, ".."),
      env: { ...process.env, ...options.env },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  cleanups.push(async () => {
    child.kill("SIGKILL");
    await child.exited;
  });
  return child;
}

async function run(
  args: readonly string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
) {
  const child = program(args, options);
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
}

const command = (dir: string, ...args: readonly string[]) =>
  run([...args, "--workspace", dir]);

function open(dir: string, origin: "browser" | "cli" = "cli") {
  return openAsSam(dir, new InMemoryEventBus(), { origin });
}

async function workspace() {
  const dir = join(await temporaryFolder(), ".atelier");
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

/** Every file of the workspace, apart from what says that a web app runs. */
async function contentOf(dir: string) {
  const found: Record<string, string> = {};
  const entries = await readdir(dir, { recursive: true }).catch(() => []);
  for (const path of entries.sort()) {
    if (/web-app|write\.lock|^extensions/.test(path.replace(".local/", ""))) {
      continue;
    }
    const full = join(dir, path);
    if ((await stat(full)).isFile()) found[path] = await Bun.file(full).text();
  }
  return found;
}

const PATCH = ["page", "patch", "spec", "--find", "15", "--replace", "10"];

/** Commands of each kind that need the web app. */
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
  await webAppFor(dir);
  const before = await contentOf(dir);
  const { out, err, code } = await command(
    dir,
    ...["page", "patch", "spec", "--json", "no-such-file.json"],
  );
  expect([code, out]).toEqual([1, ""]);
  expect(err).toContain('There is no file "no-such-file.json" for --json.');
  expect(await contentOf(dir)).toEqual(before);
});

test("the controller says how to start the web app, on the port that it was given", async () => {
  const { dir, id } = await workspace();
  const controller = program([
    ...["controller", "--initiative", id, "--workspace", dir],
    ...["--port", "1"],
  ]);
  const decoder = new TextDecoder();
  let out = "";
  for await (const chunk of controller.stdout) {
    out += decoder.decode(chunk);
    if (out.includes("Waiting")) break;
  }
  expect(out).toContain(`atelier serve --workspace ${dir} --port 1\n`);
}, 20_000);

describe("without a web app", () => {
  test("a command stops, says how to start one, and changes nothing", async () => {
    const { dir } = await workspace();
    const before = await contentOf(dir);
    for (const args of [...NEEDING_IT, ["init", "--title", "Second"]]) {
      const { out, err, code } = await command(dir, ...args);
      expect([args, code, out]).toEqual([args, 1, ""]);
      expect(err).toContain(`atelier serve --workspace ${dir}`);
      expect(err).toContain("sandbox");
      expect(err).toContain("port 4173");
      expect(err).toContain("Never start a second web app");
    }
    expect(await contentOf(dir)).toEqual(before);
  }, 30_000);

  test("`init` creates the workspace, and what reads none works", async () => {
    const dir = join(await temporaryFolder(), ".atelier");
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
  }, 20_000);

  test("`init` also works through a web app, and only once", async () => {
    const dir = join(await temporaryFolder(), ".atelier");
    await webAppFor(dir);
    expect((await command(dir, "init", "--title", "Login")).code).toBe(0);
    const again = await command(dir, "init", "--title", "Two");
    expect(again.code).toBe(1);
    expect(again.err).toContain("has an initiative already");
    expect(await open(dir).manageInitiatives.listInitiatives()).toHaveLength(1);
  });

  test("no command runs the code of an extension", async () => {
    const dir = join(await temporaryFolder(), ".atelier");
    const ran = join(dir, "..", "ran");
    await Bun.write(
      join(dir, "extensions", "rfc", "server.ts"),
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(ran)}, "");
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
    const file = join(
      dir,
      ...["initiatives", initiative?.id ?? "", "initiative.json"],
    );
    await Bun.write(
      file,
      JSON.stringify({ ...(await Bun.file(file).json()), playbookId: "rfc" }),
    );
    for (const args of [["outline"], ["--skill"]]) {
      const { err, code } = await command(dir, ...args);
      expect([args, code]).toEqual([args, 1]);
      expect(err).toContain("Cannot connect to the web app");
    }
    expect((await command(dir, "recovery", "activate")).code).toBe(0);
    expect(await Bun.file(ran).exists()).toBe(false);
  }, 30_000);

  test("a command prints the upgrade prompt or the read error itself", async () => {
    const { dir, id } = await workspace();
    await Bun.write(join(dir, "workspace.json"), '{"coreDataVersion": 2}');
    const before = await contentOf(dir);
    const old = await command(dir, "outline");
    expect(old.code).toBe(1);
    expect(old.err).toContain("saved by an older version of Atelier");
    expect(await contentOf(dir)).toEqual(before);

    await Bun.write(join(dir, "workspace.json"), '{"coreDataVersion": 999}');
    expect((await command(dir, "outline")).err).toContain("newer version");

    await rm(join(dir, "workspace.json"));
    await Bun.write(join(dir, "initiatives", id, "initiative.json"), "{");
    const broken = await command(dir, "outline");
    expect(broken.code).toBe(1);
    expect(broken.err).not.toContain("atelier serve");
    expect(broken.err).toContain("JSON");
  }, 20_000);
});

/**
 * Stands for a web app with other code, or one that stops answering. It counts the commands
 * that reach it.
 */
async function fakeWebApp(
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
        const proof = await access.proveWebApp.prove({ nonce, address }, [
          address,
        ]);
        return Response.json({ ...status, proof: { address, ...proof } });
      }
      commands++;
      return answer(self);
    },
  });
  cleanups.push(() => server.stop(true));
  await Bun.write(
    webAppAddressFile(dir),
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

describe("a web app with other code", () => {
  const { files } = captureAtelierCode();
  test.each([
    ["an older release", { version: "0.0.1" }, "The web app runs older code"],
    ["changed code", { changed: true }, "The web app runs older code"],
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
      const fake = await fakeWebApp(dir, statusOf(dir, change));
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
    const fake = await fakeWebApp(dir, status);
    const { code, err } = await command(dir, ...PATCH);
    expect(code).toBe(1);
    expect(err).toContain("earlier version");
    expect(err).toContain("Restart it");
    expect(fake.commands()).toBe(0);
  });

  test("one of another workspace is not used", async () => {
    const { dir } = await workspace();
    const other = await workspace();
    const web = await webAppFor(other.dir);
    await Bun.write(
      webAppAddressFile(dir),
      JSON.stringify({ url: web.server.url.origin }),
    );
    const before = await contentOf(other.dir);
    const { code, err } = await command(dir, ...PATCH);
    expect(code).toBe(1);
    expect(err).toContain("Cannot connect to the web app");
    expect(await contentOf(other.dir)).toEqual(before);
  });
});

test("after a broken connection, a command does not know whether it saved, and does not try again", async () => {
  const { dir } = await workspace();
  const fake = await fakeWebApp(dir, statusOf(dir), (server) => {
    void server.stop(true);
    return new Promise<Response>(() => {});
  });
  const { code, out, err } = await command(dir, ...PATCH);
  expect([code, out]).toEqual([1, ""]);
  expect(err).toContain("does not know whether it saved");
  expect(fake.commands()).toBe(1);
});

test("a command reaches the web app although a proxy is set", async () => {
  const { dir } = await workspace();
  await webAppFor(dir);
  const proxy = "http://127.0.0.1:1";
  const { code, err } = await run(["outline", "--workspace", dir], {
    env: { HTTP_PROXY: proxy, http_proxy: proxy, NO_PROXY: "", no_proxy: "" },
  });
  expect([code, err]).toEqual([0, ""]);
});

test("a command reads the file of `--json` from its own folder, and the web app reads none", async () => {
  const { dir, useCases } = await workspace();
  const web = await webAppFor(dir);
  const folder = await temporaryFolder();
  await Bun.write(
    join(folder, "question.json"),
    '{"title": "How long does a session last?"}',
  );
  await Bun.write(join(folder, "hunks.json"), '[{"find":"15","replace":"20"}]');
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

  // Sent as it is, a path stays text, also one that the web app could read.
  const status = (await (await web.fetch("/api/web-app")).json()) as {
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
  // A command for an earlier run of the web app is not run either.
  expect((await send("earlier", PATCH)).error).toContain("No changes");
  expect(await contentOf(dir)).toEqual(before);
}, 20_000);

test("a command cannot accept a decision or answer a question as the user", async () => {
  const { dir, useCases } = await workspace();
  await webAppFor(dir);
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
  expect(accepted.err).toContain("with the button in the browser");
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
}, 20_000);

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
  await webAppFor(dir);
  const forgotten = await command(dir, ...PATCH);
  expect(forgotten.code).toBe(1);
  expect(forgotten.err).toContain("Add --initiative <id>");
  expect((await command(dir, ...PATCH, "--initiative", id)).code).toBe(0);
  expect(
    (await command(dir, "initiative", "list", "--initiative", id)).err,
  ).toContain("does not take --initiative");
}, 20_000);

const EXTENSION = `export const operations = [{
  name: "say", description: "Says.", input: {}, output: {},
  run: async () => ({ checked: [], conflicts: [] }),
}];`;

describe("an extension", () => {
  test.each([
    ["was changed", "extensions/words/server.js", `${EXTENSION}\n// 2`],
    [
      "imports something that changed",
      "extensions/words/helper.js",
      "export const more = 2;",
    ],
  ])(
    "that %s stops every command until the web app restarts",
    async (_, file, text) => {
      const { dir, useCases } = await workspace();
      await Bun.write(
        join(dir, "extensions/words/helper.js"),
        "export const more = 1;",
      );
      await Bun.write(
        join(dir, "extensions/words/server.js"),
        `import "./helper.js";\n${EXTENSION}`,
      );
      await useCases.sendSignal.send({
        tasks: [{ action: "comment", message: "Fix this" }],
      });
      const work = await useCases.claimTasks.claimNext();
      if (!work) throw new Error("Nothing to claim");
      await webAppFor(dir);
      expect((await command(dir, "words", "say")).code).toBe(0);

      await Bun.write(join(dir, file), text);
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
    await webAppFor(dir);
    const folder = join(dir, "extensions", "notes");
    await mkdir(folder, { recursive: true });
    const describe = (name: string) =>
      Bun.write(
        join(folder, "playbook.yaml"),
        `name: ${name}\nextendsPlaybookId: hyperagentic\n`,
      );
    await describe("Notes");
    expect((await command(dir, "notes", "--help")).out).toContain("Notes");
    await describe("Minutes");
    await Bun.write(
      join(folder, "templates", "daily.yaml"),
      "id: daily\nname: Daily\nphase: discuss\nslug: daily\ntitle: Daily\nsummary: s\nbody: b\n",
    );
    const listed = await command(dir, "notes", "template", "list");
    expect([listed.code, listed.err]).toEqual([0, ""]);
    expect(listed.out).toContain("daily");
    expect((await command(dir, "notes", "--help")).out).toContain("Minutes");
  }, 20_000);

  test("that `atelier serve` could not load is named by each command", async () => {
    const { dir } = await workspace();
    await Bun.write(
      join(dir, "extensions/broken/server.js"),
      'throw new Error("a part is missing");',
    );
    await allowExtensions(dir);
    const server = Bun.spawn(
      [
        process.execPath,
        ...testProgram("serve", "--port", "0", "--workspace", dir),
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    cleanups.push(async () => {
      server.kill("SIGKILL");
      await server.exited;
    });
    await until("the web app", () => Bun.file(webAppAddressFile(dir)).exists());
    const listed = await command(dir, "outline");
    expect(listed.code).toBe(0);
    expect(listed.err).toContain(
      'extension "broken" was not loaded: a part is missing',
    );
    // Fixing it is a change of the code, so the web app has to restart.
    await Bun.write(join(dir, "extensions/broken/server.js"), EXTENSION);
    expect((await command(dir, "outline")).err).toContain("Restart it");
    server.kill("SIGTERM");
    await server.exited;
  }, 30_000);
});

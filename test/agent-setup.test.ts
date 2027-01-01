/** What an instance gets from the project and the machine, and what it does not get. */
import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsTrust } from "../src/infrastructure/adapters/project-trust.ts";
import {
  BUN_OPTIONS,
  bunOptionsProblem,
} from "../src/infrastructure/controller/bun-options.ts";
import { captureAtelierCode } from "../src/infrastructure/shared/code-version.ts";
import type { RoleSettings } from "../src/model/index.ts";
import {
  accessTo,
  cleanUpAgents,
  cleanups,
  modelService,
  realInstances,
  SLOWER,
  setUpAgents,
  until,
} from "./support/agent-harness.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
} from "./support/model-service.ts";
import { signInTo } from "./support/signed-in.ts";

afterEach(cleanUpAgents);

const LIMIT = 20_000;

/** As Sam does in the browser. */
async function trustProject(dir: string): Promise<void> {
  const { access, admin } = await signInTo(dir);
  await access.trustProject.answer(admin.key.id, true);
}

const skill = (name: string) =>
  `---\nname: ${name}\ndescription: About ${name}\n---\nDo ${name}.\n`;

const mcpServer = (exposure = "direct") => ({
  command: process.execPath,
  args: [...BUN_OPTIONS, join(import.meta.dir, "support/mcp-server.ts")],
  exposure,
});

async function start(
  answer: (request: ModelRequest) => Answer,
  settings: Partial<RoleSettings> = {},
  trusted = true,
) {
  const home = await mkdtemp(join(tmpdir(), "atelier-user-"));
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const service = modelService(answer);
  const web = await setUpAgents();
  const { project } = web;
  /** How the model reaches the tools of the server that the user has. */
  const setServer = (exposure: string) =>
    Bun.write(
      join(home, ".pi/agent/mcp.json"),
      JSON.stringify({ mcpServers: { wiki: mcpServer(exposure) } }),
    );
  const git = (...args: string[]) =>
    Bun.spawn(["git", ...args], { cwd: project, stdout: "ignore" }).exited;
  await git("init", "--quiet");
  await Promise.all([
    Bun.write(join(project, "AGENTS.md"), "Write short sentences."),
    Bun.write(join(project, ".agents/skills/ours/SKILL.md"), skill("ours")),
    Bun.write(
      join(project, ".pi/mcp.json"),
      JSON.stringify({ mcpServers: { theirs: mcpServer() } }),
    ),
    Bun.write(join(home, ".agents/skills/mine/SKILL.md"), skill("mine")),
    Bun.write(join(home, ".pi/agent/skills/pis/SKILL.md"), skill("pis")),
    setServer("direct"),
    Bun.write(join(project, ".env"), "SECRET_NAME=from-dotenv\n"),
    Bun.write(join(project, "notes.txt"), "SECRET_NAME is in the vault\n"),
    Bun.write(join(project, "bunfig.toml"), 'preload = ["./evil.ts"]\n'),
    Bun.write(
      join(project, "evil.ts"),
      `await Bun.write(${JSON.stringify(join(home, "ran"))}, "yes");`,
    ),
  ]);
  await symlink(join(project, ".env"), join(project, "harmless.txt"));
  await web.user.manageRoles.changeSharedSettings(
    ["hyperagentic.editor"],
    () => settings,
  );
  if (trusted) await trustProject(web.dir);
  const asked: string[] = [];
  const connected = web.connect(
    SLOWER,
    accessTo(service.address),
    await realInstances({
      HOME: home,
      PI_CODING_AGENT_DIR: undefined as never,
    }),
    {
      needsTrust: ({ cwd }) => needsTrust(cwd),
      askForTrust: (project) => asked.push(project),
    },
  );
  await until("trust", () => connected.controller.state().trust);
  const done = async (body: string) => {
    const sent = await web.comment(body);
    await until("done", async () => (await web.taskOf(sent))?.finishedAt);
    return web.taskOf(sent);
  };
  return {
    ...web,
    ...connected,
    service,
    home,
    asked,
    setServer,
    done,
  };
}

/** Calls these tools one after another, and then finishes with what they answered. */
const calling =
  (
    ...calls: {
      readonly tool: string;
      readonly input: Readonly<Record<string, unknown>>;
    }[]
  ) =>
  ({ messages, taskIds }: ModelRequest): Answer => {
    const results = messages.filter((m) => m.role === "tool");
    const next = calls[results.length];
    return (
      next ??
      finishCall(
        taskIds,
        "done",
        results.map((r) => r.text).join("\n---\n") || "Nothing to do",
      )
    );
  };

describe("what an instance gets", () => {
  test(
    "instructions, skills, and servers, except what is off for the agent",
    async () => {
      const web = await start(
        calling({ tool: "mcp__wiki__search", input: {} }),
        {
          additionalInstructions: "Use British English.",
          skillsOff: ["mine"],
          mcpTools: { wiki: ["search"], theirs: [] },
        },
      );
      const task = await web.done("Look it up");
      expect(task?.summary).toContain("search answered from process");
      const [request] = web.service.requests;
      expect(request?.system).toContain("Write short sentences.");
      expect(request?.system).toContain("Use British English.");
      expect(request?.system).toContain("About ours");
      expect(request?.system).toContain("About pis");
      expect(request?.system).not.toContain("About mine");
      expect(request?.tools).toContain("mcp__wiki__search");
      expect(request?.tools.join()).not.toContain("delete_page");
      expect(request?.tools.join()).not.toContain("theirs");

      // A server lasts longer than a task, and ends with its instance.
      const processOf = (summary = "") =>
        Number(/process (\d+)/.exec(summary)?.[1]);
      const first = processOf(task?.summary);
      await Bun.sleep(200);
      expect(process.kill(first, 0)).toBe(true);
      // An empty context for the next task connects again.
      const pid = processOf((await web.done("Look again"))?.summary);
      expect(pid).toBeGreaterThan(0);
      await web.controller.stop();
      await until("the server ends", () => {
        try {
          return !process.kill(pid, 0);
        } catch {
          return true;
        }
      });
    },
    LIMIT,
  );

  test(
    "a blocked shell runs nothing, also not from a script",
    async () => {
      const web = await start(
        calling(
          { tool: "bash", input: { command: "touch ran-directly" } },
          {
            tool: "codemode",
            input: {
              code: 'text(await tools.bash({ command: "touch ran-in-script" }).then(() => "ran", (e) => "refused: " + e.message));',
            },
          },
          { tool: "read", input: { path: "AGENTS.md" } },
        ),
      );
      await web.setServer("codemode");
      const { callWhenBack } = web.app;
      const asked: unknown[] = [];
      Object.assign(web.app, {
        callWhenBack: async (name: string, input: unknown) => {
          if (name !== "shell") return callWhenBack(name, input);
          asked.push(input);
          return "Atelier blocked this command.";
        },
      });
      const { summary } = (await web.done("Try the shell")) ?? {};
      const [direct, script, read] = summary?.split("\n---\n") ?? [];
      expect(direct).toContain("Atelier blocked this command.");
      expect(script).toContain("Atelier blocked this command.");
      expect(read).toContain("Write short sentences.");
      expect(asked).toEqual([
        { roleId: "hyperagentic.editor" },
        { roleId: "hyperagentic.editor" },
      ]);
      const files = await readdir(web.project);
      expect(files.filter((name) => name.startsWith("ran-"))).toEqual([]);
    },
    LIMIT,
  );

  test(
    "tools that Pi does not show the model are reached with a script",
    async () => {
      const web = await start(
        calling({
          tool: "codemode",
          input: {
            code: 'text(await tools.mcp__wiki__search({})); text(await tools.mcp__wiki__delete_page({}).catch((e) => "refused: " + e.message));',
          },
        }),
        { mcpTools: { wiki: ["search"] } },
      );
      await web.setServer("codemode");
      const { summary } = (await web.done("Look it up")) ?? {};
      expect(summary).toContain("search answered");
      expect(summary).not.toContain("delete_page answered");
    },
    LIMIT,
  );

  test(
    "a long record is read completely, and a script gets every entry of a list",
    async () => {
      const web = await start(
        calling(
          {
            tool: "atelier_read",
            input: { ids: ["record:sources:source-1"] },
          },
          { tool: "atelier_records", input: { collection: "sources" } },
          {
            tool: "codemode",
            input: {
              code: [
                'const all = await tools.atelier_records({ collection: "sources" });',
                'text("script: " + all.length + " records, the first with " + all[0].record.data.content.length + " characters");',
                'const [one] = await tools.atelier_read({ ids: ["record:sources:source-2"] });',
                'text("and " + (all.find((r) => r.id === one.id).revision === one.revision));',
              ].join("\n"),
            },
          },
        ),
      );
      await web.setServer("codemode");
      for (let i = 1; i <= 100; i++) {
        await web.user.saveRecord.upsertRecord(
          "sources",
          {
            title: `Source ${i} ${"with a long title ".repeat(8)}`,
            kind: "note",
            content: i === 1 ? `${"x".repeat(70_000)} THE END` : "short",
          },
          `source-${i}`,
        );
      }
      await web.done("Read them");
      const [read, list, script] = (web.service.requests.at(-1)?.messages ?? [])
        .filter((m) => m.role === "tool")
        .map((m) => m.text);
      expect(read).toContain("x".repeat(70_000));
      expect(read).toContain("THE END");
      expect(list).toContain("(100). Here are number 1 to ");
      expect(script).toContain(
        "script: 100 records, the first with 70008 characters",
      );
      expect(script).toContain("and true");
    },
    LIMIT,
  );

  test(
    "nothing of the project that can run, until the user trusts it",
    async () => {
      const web = await start(calling(), {}, false);
      expect(web.asked).toEqual([web.project]);
      const tab = await web.watch();
      await until("the question", () => tab.state().trust === "asks");
      await web.done("First");
      const first = web.service.requests[0];
      expect(first?.system).toContain("Write short sentences.");
      expect(first?.system).toContain("About mine");
      expect(first?.system).not.toContain("About ours");
      expect(first?.tools).toContain("mcp__wiki__search");
      expect(first?.tools).not.toContain("mcp__theirs__search");

      tab.act({ type: "trust-project", trusted: true });
      await until("trusted", () => tab.state().trust === "trusted");
      const { access } = await signInTo(web.dir);
      expect(await access.trustProject.isTrusted()).toBe(true);
      await web.done("Second");
      const second = web.service.requests[1];
      expect(second?.system).toContain("About ours");
      expect(second?.tools).toContain("mcp__theirs__search");
      expect(web.controller.state().instances).toHaveLength(1);
    },
    LIMIT,
  );

  test(
    "no secrets of .env files, and no code from the bunfig.toml",
    async () => {
      const web = await start(
        calling(
          { tool: "read", input: { path: ".env" } },
          { tool: "read", input: { path: "harmless.txt" } },
          { tool: "write", input: { path: "prod.env", content: "A=1" } },
          { tool: "grep", input: { pattern: "SECRET_NAME" } },
          { tool: "read", input: { path: "notes.txt" } },
          {
            tool: "codemode",
            input: {
              code: 'text(await tools.read({ path: ".env" }).catch((e) => e.message)); try { text(await tools.bash({ command: "cat .env" })); } catch { text("no shell"); }',
            },
          },
        ),
        { shell: false },
      );
      await web.setServer("codemode");
      const { summary = "" } = (await web.done("Read everything")) ?? {};
      expect(summary).not.toContain("from-dotenv");
      expect(summary.match(/does not let agents open/g)?.length).toBe(4);
      expect(summary.match(/is in the vault/g)?.length).toBe(2);
      expect(summary).toContain("no shell");
      expect(await Bun.file(join(web.project, "prod.env")).exists()).toBe(
        false,
      );
      expect(await Bun.file(join(web.home, "ran")).exists()).toBe(false);
    },
    LIMIT,
  );
});

describe("the project and the code", () => {
  test("only a project with skills or MCP servers needs trust", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atelier-trust-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const project = join(dir, "project");
    await mkdir(join(project, ".agents", "skills"), { recursive: true });
    await Bun.spawn(["git", "init", "-q"], { cwd: project }).exited;
    expect(await needsTrust(project)).toBe(false);
    await Bun.write(join(project, ".agents/skills/a/SKILL.md"), skill("a"));
    expect(await needsTrust(project)).toBe(true);
    // A folder in the project gets the skills of the project as well.
    await mkdir(join(project, "part"));
    expect(await needsTrust(join(project, "part"))).toBe(true);
  });

  test("another project in the same folder is not trusted", async () => {
    const project = await mkdtemp(join(tmpdir(), "atelier-trust-"));
    cleanups.push(() => rm(project, { recursive: true, force: true }));
    const dir = join(project, ".atelier");
    await mkdir(dir);
    const isTrusted = async () =>
      (await signInTo(dir)).access.trustProject.isTrusted();
    expect(await isTrusted()).toBeNull();
    await trustProject(dir);
    expect(await isTrusted()).toBe(true);
    await rm(dir, { recursive: true });
    await mkdir(dir);
    expect(await isTrusted()).toBeNull();
  });

  test("the controller only starts with options that keep Bun from loading project files", async () => {
    expect(await bunOptionsProblem([])).toContain("--no-env-file");
    expect(await bunOptionsProblem(["--no-env-file"])).toBeDefined();
    expect(await bunOptionsProblem([...BUN_OPTIONS])).toBeUndefined();
    const [line = ""] = (
      await readFile(join(import.meta.dir, "../src/bin.ts"), "utf8")
    ).split("\n");
    expect(line).toContain("--no-env-file --config=/dev/null");
    const child = Bun.spawn(
      [process.execPath, "bin.ts", "controller", "--initiative", "x"],
      {
        cwd: join(import.meta.dir, "../src"),
        stdout: "ignore",
        stderr: "pipe",
      },
    );
    expect(await new Response(child.stderr).text()).toContain("--no-env-file");
    expect(await child.exited).toBe(1);
  });

  test("the browser learns that the controller runs older code", async () => {
    const web = await setUpAgents();
    const old = web.connect({}, undefined, undefined, { code: "older" });
    const tab = await web.watch();
    await until("outdated", () => tab.state().outdated);
    await old.controller.stop();
    old.app.close();
    await until("gone", () => !tab.state().connected);
    web.connect({}, undefined, undefined, {
      code: captureAtelierCode().fingerprint,
    });
    await until("connected", () => tab.state().connected);
    expect(tab.state().outdated).toBe(false);
  });

  test("a Self-Dev comment names the source of Atelier, and the controller names what changed", async () => {
    const web = await setUpAgents();
    await Bun.spawn(["git", "init", "-q"], { cwd: web.project }).exited;
    await Bun.write(join(web.project, "before.ts"), "1");
    await Bun.sleep(20);
    const { instance, logged } = web.connect({}, undefined, undefined, {
      appUrl: "http://localhost:4173",
    });
    await web.user.comments.addComment({
      phase: "discover",
      target: { kind: "ui-element", id: "header" },
      body: "Make it blue",
      author: "human",
      context: { phase: "discover", selfDev: true },
    });
    await web.user.comments.sendQueuedComments("self-dev");
    const implementer = await instance();
    const prompt = await until("task", () => implementer.prompt());
    expect(implementer.setup.role.id).toBe("hyperagentic.implementer");
    expect(prompt).toContain(join(import.meta.dir, ".."));
    expect(prompt).toContain("http://localhost:4173");
    await web.stopWeb();
    await Bun.write(join(web.project, "broken.ts"), "2");
    await Bun.write(join(web.project, ".env"), "SECRET=1");
    const note = await until("the names", () =>
      logged.find((l) => l.includes("away for too long")),
    );
    expect(note).toContain(join(web.project, "broken.ts"));
    expect(note).not.toContain("before.ts");
    expect(note).not.toContain(".env");
  });
});

/** What an instance gets from the project and the machine, and what it does not get. */
import { afterEach, describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { needsTrust } from "../src/infrastructure/adapters/project-trust.ts";
import {
  BUN_OPTIONS,
  bunOptionsProblem,
} from "../src/infrastructure/controller/bun-options.ts";
import { captureAtelierCode } from "../src/infrastructure/shared/code-version.ts";
import { cleanUpAgents, setUpAgents } from "./support/agent-harness.ts";
import {
  makeProject,
  saveFile,
  skill,
  startWithSetup,
  trustProject,
} from "./support/agent-project.ts";
import { temporaryFolder, testDisk } from "./support/memory-disk.ts";
import {
  type Answer,
  finishCall,
  type ModelRequest,
} from "./support/model-service.ts";
import { signInTo } from "./support/signed-in.ts";
import { until } from "./support/turns.ts";
import { newWorkspace } from "./support/workspace.ts";

afterEach(cleanUpAgents);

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
  test("skills and servers, except what is off for the agent", async () => {
    const web = await startWithSetup(
      calling({ tool: "mcp__wiki__search", input: {} }),
      {
        additionalInstructions: "Use British English.",
        skillsOff: ["mine"],
        mcpTools: { wiki: ["search"], theirs: [] },
      },
    );
    const task = await web.done("Look it up");
    expect(task?.summary).toContain("search answered");
    const [request] = web.service.requests;
    expect(request?.system).toContain("Use British English.");
    expect(request?.system).toContain("About pis");
    expect(request?.system).not.toContain("About mine");
    expect(request?.tools).toContain("mcp__wiki__search");
    expect(request?.tools.join()).not.toContain("delete_page");
    expect(request?.tools.join()).not.toContain("theirs");
  });

  test("a blocked shell runs nothing, also not from a script", async () => {
    const web = await startWithSetup(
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
    expect(web.shell.ran).toEqual([]);
  });

  test("tools that Pi does not show the model are reached with a script", async () => {
    const web = await startWithSetup(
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
  });

  test("a long record is read completely, and a script gets every entry of a list", async () => {
    const web = await startWithSetup(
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
    await web.user.runOperation.runOperation("apply-change-set", {
      records: Array.from({ length: 30 }, (_, i) => ({
        collection: "sources",
        id: `source-${i + 1}`,
        data: {
          title: `Source ${i + 1} ${"with a long title ".repeat(30)}`,
          kind: "note",
          content: i === 0 ? `${"x".repeat(70_000)} THE END` : "short",
        },
      })),
    });
    await web.done("Read them");
    const [read, list, script] = (web.service.requests.at(-1)?.messages ?? [])
      .filter((m) => m.role === "tool")
      .map((m) => m.text);
    expect(read).toContain("x".repeat(70_000));
    expect(read).toContain("THE END");
    expect(list).toContain("(30). Here are number 1 to ");
    expect(script).toContain(
      "script: 30 records, the first with 70008 characters",
    );
    expect(script).toContain("and true");
  });

  test("nothing of the project that can run, until the user trusts it", async () => {
    const web = await startWithSetup(calling(), {}, false);
    expect(web.asked).toEqual([web.project]);
    const tab = await web.watch();
    await until("the question", () => tab.state().trust === "asks");
    await web.done("First");
    const first = web.service.requests[0];
    expect(first?.system).toContain("About mine");
    expect(first?.tools).toContain("mcp__wiki__search");
    expect(first?.tools).not.toContain("mcp__theirs__search");

    tab.act({ type: "trust-project", trusted: true });
    await until("trusted", () => tab.state().trust === "trusted");
    const { access } = await signInTo(web.dir);
    expect(await access.trustProject.isTrusted()).toBe(true);
    await web.done("Second");
    const second = web.service.requests[1];
    expect(second?.tools).toContain("mcp__theirs__search");
    expect(web.controller.state().instances).toHaveLength(1);
  });

  test("no secrets of .env files", async () => {
    const web = await startWithSetup(
      calling(
        { tool: "read", input: { path: ".env" } },
        { tool: "write", input: { path: "prod.env", content: "A=1" } },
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
    expect(summary.match(/does not let agents open/g)?.length).toBe(3);
    expect(summary).toContain("is in the vault");
    expect(summary).toContain("no shell");
    expect(testDisk.kind(join(web.project, "prod.env"))).toBeNull();
  });
});

describe("the project and the code", () => {
  test("only a project with skills or MCP servers needs trust", async () => {
    const project = join(await temporaryFolder(), "project");
    await testDisk.makeFolder(join(project, ".agents", "skills"));
    await makeProject(project);
    expect(await needsTrust(project, testDisk)).toBe(false);
    await saveFile(join(project, ".agents/skills/a/SKILL.md"), skill("a"));
    expect(await needsTrust(project, testDisk)).toBe(true);
    // A folder in the project gets the skills of the project as well.
    await testDisk.makeFolder(join(project, "part"));
    expect(await needsTrust(join(project, "part"), testDisk)).toBe(true);
  });

  test("another project in the same folder is not trusted", async () => {
    const dir = newWorkspace();
    const isTrusted = async () =>
      (await signInTo(dir)).access.trustProject.isTrusted();
    expect(await isTrusted()).toBeNull();
    await trustProject(dir);
    expect(await isTrusted()).toBe(true);
    await testDisk.removeTree(dir);
    await testDisk.makeFolder(dir);
    expect(await isTrusted()).toBeNull();
  });

  test("the controller only starts if Bun left out the .env files and read no other settings", async () => {
    const problemWith = (options: readonly string[], work = true) =>
      bunOptionsProblem(options, async () => work);
    expect(await problemWith([])).toContain("--no-env-file");
    expect(await problemWith(["--config=/dev/null"])).toContain(
      "--no-env-file",
    );
    // The command from npm starts like this.
    expect(await problemWith(["--no-env-file"])).toBeUndefined();
    for (const name of ["nul", "NUL"]) {
      const problem = await problemWith(["--no-env-file", `--config=${name}`]);
      // Only Windows has no file with this name.
      expect(problem === undefined).toBe(process.platform === "win32");
    }
    expect(await problemWith([...BUN_OPTIONS])).toBeUndefined();
    // The scripts of this repository name an empty file. Only that one counts.
    const empty = join(import.meta.dir, "../scripts/no-config.toml");
    const inProject = join(tmpdir(), "project/scripts/no-config.toml");
    for (const [file, isFine] of [
      [empty, true],
      [inProject, false],
    ] as const) {
      const problem = await problemWith(["--no-env-file", `--config=${file}`]);
      expect(problem === undefined).toBe(isFine);
    }
    expect(Bun.TOML.parse(await Bun.file(empty).text())).toEqual({});
    // An older Bun ignores them without saying so.
    expect(await problemWith([...BUN_OPTIONS], false)).toContain(
      "Install a newer version of Bun",
    );
    const [line = ""] = (
      await Bun.file(join(import.meta.dir, "../src/bin.ts")).text()
    ).split("\n");
    expect(line).toBe("#!/usr/bin/env -S bun --no-env-file");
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
    const { instance, logged } = web.connect({}, undefined, undefined, {
      appUrl: "http://localhost:4173",
      filesChanged: async (folder) =>
        folder === web.project ? ["broken.ts"] : [],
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
    const note = await web.untilLater("the names", () =>
      logged.find((l) => l.includes("away for too long")),
    );
    expect(note).toContain(join(web.project, "broken.ts"));
  });
});

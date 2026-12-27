import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAgentsCommand } from "./agents-cli.ts";
import { readSettings, settingsPath } from "./settings-file.ts";

describe("atelier agents", () => {
  let workspaceDir = "";
  beforeEach(() => {
    workspaceDir = mkdtempSync(join(tmpdir(), "atelier-agents-cli-"));
  });
  afterEach(() => rmSync(workspaceDir, { recursive: true, force: true }));

  const run = (
    args: readonly string[],
    change: { readonly enable?: string; readonly disable?: string } = {},
    json = false,
  ) =>
    runAgentsCommand({
      workspaceDir,
      args,
      enable: change.enable,
      disable: change.disable,
      json,
    });
  const saved = (id: string) => {
    const own = readSettings(settingsPath(workspaceDir)).settings[id];
    return { skillsOff: own?.skillsOff, mcpTools: own?.mcpTools };
  };

  test("lists what each agent may use, with names that can be changed", () => {
    const [scout] = JSON.parse(run(["tools", "scout"], {}, true));
    const state = (name: string) =>
      scout.tools.find((t: { name: string }) => t.name === name);
    expect(state("skill:git-commit-hygiene").state).toBe("off");
    expect(state("skill:test-hygiene").state).toBe("on");
    expect(state("mcp:confluence").state).toBe("some");
    expect(state("mcp:confluence").tools).toContainEqual({
      name: "mcp:confluence/delete_page",
      on: false,
    });
    expect(state("mcp:error-tracker").onThisMachine).toBe(false);
    expect(run(["tools"])).toContain("implementer\n");
  });

  test("turns skills, servers, and tools on and off", () => {
    run(["set-tools", "assistant"], {
      disable: "skill:*,mcp:confluence,mcp:jira",
      enable: "skill:safe-dotenv,mcp:confluence/get_*",
    });
    expect(saved("assistant")).toEqual({
      skillsOff: ["git-commit-hygiene", "test-hygiene"],
      mcpTools: { confluence: ["get_page", "get_comments"], jira: [] },
    });
    // The whole server includes tools that it adds later, so there is no list.
    run(["set-tools", "assistant"], { enable: "mcp:confluence/*,mcp:jira" });
    expect(saved("assistant").mcpTools).toEqual({});
    run(["set-tools", "assistant"], { disable: "mcp:confluence/delete_page" });
    expect(saved("assistant").mcpTools?.confluence).toHaveLength(5);
  });

  test("changes several agents, and leaves the others alone", () => {
    const before = saved("reviewer");
    run(["set-tools", "assistant,editor"], { disable: "mcp:*" });
    expect(saved("assistant").mcpTools?.jira).toEqual([]);
    expect(saved("editor").mcpTools?.jira).toEqual([]);
    expect(saved("reviewer")).toEqual(before);
    run(["set-tools", "all"], { disable: "skill:test-hygiene" });
    expect(saved("reviewer").skillsOff).toEqual(["test-hygiene"]);
  });

  test("saves nothing if a name is wrong", () => {
    expect(() =>
      run(["set-tools", "all"], { disable: "skill:safe-dotenv,skill:typo" }),
    ).toThrow('Nothing matches "skill:typo"');
    expect(() => run(["set-tools", "nobody"], { disable: "skill:*" })).toThrow(
      'There is no agent "nobody"',
    );
    // Its tools are unknown until someone signed in.
    expect(() =>
      run(["set-tools", "assistant"], { disable: "mcp:jira/get_issue" }),
    ).toThrow("connected once");
    expect(() => run(["set-tools", "all"])).toThrow("Usage");
    expect(() => readFileSync(settingsPath(workspaceDir))).toThrow();
  });
});

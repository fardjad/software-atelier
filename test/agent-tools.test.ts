import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { runRoleCommand } from "../src/infrastructure/web-server/role-command.ts";
import { startAtelierServer } from "../src/infrastructure/web-server/server.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";

/** What agents found on this machine. Nobody signed in to jira, so its tools are unknown. */
const KNOWN = {
  skills: ["git-commit-hygiene", "test-hygiene", "safe-dotenv"],
  extensions: ["rtk.ts"],
  mcpTools: {
    confluence: [
      "search",
      "get_page",
      "get_comments",
      "create_page",
      "update_page",
      "delete_page",
    ],
    jira: [],
  },
};

describe("tools of a role", () => {
  let workspaceDir = "";
  let useCases: UseCases;
  beforeEach(async () => {
    workspaceDir = mkdtempSync(join(tmpdir(), "atelier-agents-cli-"));
    useCases = createTestUseCases(
      new FilesystemRepository(workspaceDir, EMBEDDED_PLAYBOOK_BUNDLES),
      new InMemoryEventBus(),
    );
    await useCases.manageInitiatives.createInitiative({ title: "A" });
    await useCases.manageRoles.changeKnownTools(() => KNOWN);
    await useCases.manageRoles.changeSharedSettings(["researcher"], () => ({
      skillsOff: ["git-commit-hygiene"],
      mcpTools: {
        confluence: ["search", "get_page", "get_comments"],
        "error-tracker": ["search_errors"],
      },
    }));
  });
  afterEach(() => rmSync(workspaceDir, { recursive: true, force: true }));

  const run = (
    [action = "", ...args]: readonly string[],
    change: { readonly enable?: string; readonly disable?: string } = {},
    json = false,
  ) =>
    runRoleCommand({
      useCases,
      action,
      args,
      enable: change.enable,
      disable: change.disable,
      json,
    });
  const saved = async (id: string) => {
    const own = (await useCases.manageRoles.listRoleSettings())[id]?.shared;
    return { skillsOff: own?.skillsOff, mcpTools: own?.mcpTools };
  };

  test("lists what each agent may use, with names that can be changed", async () => {
    const [researcher] = JSON.parse(
      await run(["tools", "researcher"], {}, true),
    );
    const state = (name: string) =>
      researcher.tools.find((t: { name: string }) => t.name === name);
    expect(state("skill:git-commit-hygiene").state).toBe("off");
    expect(state("skill:test-hygiene").state).toBe("on");
    expect(state("mcp:confluence").state).toBe("some");
    expect(state("mcp:confluence").tools).toContainEqual({
      name: "mcp:confluence/delete_page",
      on: false,
    });
    expect(state("mcp:error-tracker").onThisMachine).toBe(false);
    expect(await run(["tools"])).toContain("implementer\n");
  });

  test("turns skills, servers, and tools on and off", async () => {
    await run(["set-tools", "assistant"], {
      disable: "skill:*,mcp:confluence,mcp:jira",
      enable: "skill:safe-dotenv,mcp:confluence/get_*",
    });
    expect(await saved("assistant")).toEqual({
      skillsOff: ["git-commit-hygiene", "test-hygiene"],
      mcpTools: { confluence: ["get_page", "get_comments"], jira: [] },
    });
    // The whole server includes tools that it adds later, so there is no list.
    await run(["set-tools", "assistant"], {
      enable: "mcp:confluence/*,mcp:jira",
    });
    expect((await saved("assistant")).mcpTools).toEqual({});
    await run(["set-tools", "assistant"], {
      disable: "mcp:confluence/delete_page",
    });
    expect((await saved("assistant")).mcpTools?.confluence).toHaveLength(5);
  });

  test("changes several agents, and leaves the others alone", async () => {
    const before = await saved("reviewer");
    await run(["set-tools", "assistant,editor"], { disable: "mcp:*" });
    expect((await saved("assistant")).mcpTools?.jira).toEqual([]);
    expect((await saved("editor")).mcpTools?.jira).toEqual([]);
    expect(await saved("reviewer")).toEqual(before);
    await run(["set-tools", "all"], { disable: "skill:test-hygiene" });
    expect((await saved("reviewer")).skillsOff).toEqual(["test-hygiene"]);
  });

  test("an extension is off until it is turned on by name, and only for you", async () => {
    const extensionsOf = async (id: string) =>
      (await useCases.manageRoles.listRoleSettings())[id];
    expect(await run(["tools", "editor"])).toContain("off  extension:rtk.ts");
    // It runs code, so a broad pattern does not turn it on.
    await run(["set-tools", "editor"], { enable: "*" });
    await run(["set-tools", "editor"], { enable: "*rtk*,skill:*" }).catch(
      () => {},
    );
    expect((await extensionsOf("editor"))?.settings.extensionsOn).toEqual([]);

    expect(
      await run(["set-tools", "editor"], { enable: "extension:rtk.ts" }),
    ).toContain("on   extension:rtk.ts");
    const editor = await extensionsOf("editor");
    expect(editor?.personal).toEqual({ extensionsOn: ["rtk.ts"] });
    expect(editor?.shared).not.toHaveProperty("extensionsOn");
    expect((await extensionsOf("reviewer"))?.settings.extensionsOn).toEqual([]);

    await run(["set-tools", "editor"], { disable: "*" });
    expect((await extensionsOf("editor"))?.personal).toEqual({});
  });

  test("saves nothing if a name is wrong", async () => {
    await expect(
      run(["set-tools", "all"], { disable: "skill:safe-dotenv,skill:typo" }),
    ).rejects.toThrow('Nothing matches "skill:typo"');
    await expect(
      run(["set-tools", "nobody"], { disable: "skill:*" }),
    ).rejects.toThrow('There is no role "nobody"');
    // Its tools are unknown until someone signed in.
    await expect(
      run(["set-tools", "assistant"], { disable: "mcp:jira/get_issue" }),
    ).rejects.toThrow("connected once");
    await expect(run(["set-tools", "all"])).rejects.toThrow("Usage");
    expect((await saved("assistant")).skillsOff).toEqual([]);
  });
});

test("the browser and the CLI change the same settings, for one initiative", async () => {
  const dir = mkdtempSync(join(tmpdir(), "atelier-agents-web-"));
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
  );
  const first = await useCases.manageInitiatives.createInitiative({
    title: "A",
  });
  const { id: second } = await useCases.manageInitiatives.createInitiative({
    title: "B",
  });
  await useCases.manageRoles.changeKnownTools(() => KNOWN);
  const { server, close } = await startAtelierServer({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  const save = (initiative: string, shared: object, personal = {}) =>
    fetch(
      new URL(
        `/api/initiatives/${initiative}/roles/editor/settings`,
        server.url,
      ),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shared, personal }),
      },
    );
  const editorOf = (initiative: string) =>
    useCases.contentChanges.inInitiative(initiative, async () => {
      const own = (await useCases.manageRoles.listRoleSettings()).editor;
      if (!own) throw new Error("No editor");
      return own;
    });
  try {
    const before = (await editorOf(first.id)).shared;
    const skillsOff = ["test-hygiene"];
    const saved = await save(
      first.id,
      { ...before, skillsOff },
      { model: "my/model" },
    );
    expect(saved.status).toBe(200);
    const own = await editorOf(first.id);
    expect(own.settings).toMatchObject({ skillsOff, model: "my/model" });
    // Values that nobody changed keep following their default.
    expect(own.origins.max).toBe("default");
    expect((await editorOf(second)).settings).toEqual({
      ...before,
      extensionsOn: [],
    });
    const listed = await useCases.contentChanges.inInitiative(first.id, () =>
      runRoleCommand({
        useCases,
        action: "tools",
        args: ["editor"],
        enable: undefined,
        disable: undefined,
        json: false,
      }),
    );
    expect(listed).toContain("off  skill:test-hygiene");

    const wrong = await save(first.id, { ...before, min: 5, max: 1 });
    expect(wrong.ok).toBe(false);
    expect((await editorOf(first.id)).settings.skillsOff).toEqual(skillsOff);
  } finally {
    await close();
    rmSync(dir, { recursive: true, force: true });
  }
});

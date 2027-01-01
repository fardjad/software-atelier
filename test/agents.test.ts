import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlaybookRegistry } from "../src/application/extending/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  autoRoleFor,
  type PlaybookBundle,
  type RoleContribution,
  settingsProblem,
} from "../src/model/index.ts";
import {
  EMBEDDED_PLAYBOOK_BUNDLES,
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
} from "../src/playbooks/index.ts";
import { testProgram } from "./support/allowed-extensions.ts";
import { openAsSam } from "./support/signed-in.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const PLAYBOOK = HYPERAGENTIC_PLAYBOOK_BUNDLE.manifest.id;

/** An extension of the Playbook that brings roles. */
const extension = (
  id: string,
  roles: RoleContribution,
  extendsPlaybookId: string | undefined = PLAYBOOK,
): PlaybookBundle => ({
  manifest: {
    id,
    name: id,
    description: "",
    version: "1.0.0",
    phases: [],
    templates: [],
    ...(extendsPlaybookId ? { extendsPlaybookId } : {}),
  },
  collections: [],
  roles,
});

const translator = {
  id: "translator",
  name: "Translator",
  work: "Translations",
  editsProjectFiles: false,
  systemInstructions: "Translate.",
};
async function cli(dir: string, ...args: string[]) {
  await webAppFor(dir);
  const run = Bun.spawn(
    [process.execPath, ...testProgram(...args, "--workspace", dir)],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [out, err, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  return { out, err, code };
}

describe("roles of an initiative", () => {
  test("come from Core and the Playbook", () => {
    const registry = new PlaybookRegistry(EMBEDDED_PLAYBOOK_BUNDLES);
    const catalog = registry.roles(PLAYBOOK);
    expect(catalog.roles.map((a) => a.id)).toEqual([
      "assistant",
      "hyperagentic.architect",
      "hyperagentic.researcher",
      "hyperagentic.editor",
      "hyperagentic.engineer",
      "hyperagentic.implementer",
      "hyperagentic.reviewer",
    ]);
    for (const agent of catalog.roles) {
      expect(agent.systemInstructions).not.toBe("");
    }
    expect(
      catalog.roles.filter((r) => r.editsProjectFiles).map((r) => r.id),
    ).toEqual(["hyperagentic.engineer", "hyperagentic.implementer"]);
    // A Playbook without roles still has the assistant.
    expect(registry.roles("other").roles.map((a) => a.id)).toEqual([
      "assistant",
    ]);
  });

  test("get the requests that the fixed rules say", () => {
    const catalog = new PlaybookRegistry(EMBEDDED_PLAYBOOK_BUNDLES).roles(
      PLAYBOOK,
    );
    expect(
      [
        "comment",
        "comment",
        "self-dev-edit",
        "grill",
        "answer-question",
        "fetch-source",
        "something-else",
      ].map((action) => autoRoleFor(catalog, action)),
    ).toEqual([
      "hyperagentic.editor",
      "hyperagentic.editor",
      "hyperagentic.implementer",
      "hyperagentic.architect",
      "hyperagentic.architect",
      "hyperagentic.researcher",
      "assistant",
    ]);
  });

  test("can come from an extension of the Playbook", () => {
    const registry = new PlaybookRegistry(EMBEDDED_PLAYBOOK_BUNDLES);
    const bundle = extension("translations", {
      roles: [translator],
      auto: { translate: "translator" },
    });
    registry.register(bundle);
    // Registering it again replaces it.
    registry.register(bundle);
    const catalog = registry.roles(PLAYBOOK);
    expect(catalog.roles.at(-1)).toEqual({
      ...translator,
      id: "translations.translator",
      playbook: "translations",
      // It named none.
      sets: ["edit"],
    });
    expect(autoRoleFor(catalog, "translate")).toBe("translations.translator");
    expect(registry.roles("other").roles).toHaveLength(1);
  });

  test.each<[string, RoleContribution, string]>([
    [
      "a taken name",
      { roles: [translator, translator] },
      'There is already a role named "bad.translator".',
    ],
    [
      "a rule that exists",
      { auto: { comment: "assistant" } },
      'There is already a rule for "comment".',
    ],
    [
      "a rule for an unknown role",
      { auto: { translate: "nobody" } },
      'names the unknown role "nobody"',
    ],
    [
      "limits that contradict each other",
      {
        roles: [{ ...translator, defaults: { min: 2 } }],
      },
      "needs a maximum",
    ],
    [
      "an unknown permission set",
      { roles: [{ ...translator, sets: ["nothing"] }] },
      'unknown permission set "nothing"',
    ],
    [
      "a name that has a namespace already",
      { roles: [{ ...translator, id: "hyperagentic.translator" }] },
      'Atelier puts "bad." in front',
    ],
    [
      "a helper with a tool name that is too long for models",
      {
        roles: [{ ...translator, id: "a".repeat(60), answersAgents: "Asks." }],
      },
      "longer than 64 characters",
    ],
  ])("refuse %s", (_name, roles, message) => {
    const registry = new PlaybookRegistry(EMBEDDED_PLAYBOOK_BUNDLES);
    expect(() => registry.register(extension("bad", roles))).toThrow(message);
    expect(registry.roles(PLAYBOOK).roles).toHaveLength(7);
  });

  test("start with the permission sets that their source names", () => {
    const registry = new PlaybookRegistry(EMBEDDED_PLAYBOOK_BUNDLES);
    registry.register({
      ...extension("translations", {
        roles: [{ ...translator, sets: ["publisher", "edit"] }],
      }),
      access: {
        permissions: [{ name: "publish", description: "Publish them" }],
        sets: [
          { name: "publisher", title: "Publisher", permissions: ["publish"] },
        ],
      },
    });
    const all = ["edit", "decide-and-send-work"];
    expect(
      Object.fromEntries(
        registry.roles(PLAYBOOK).roles.map((r) => [r.id, r.sets]),
      ),
    ).toEqual({
      assistant: ["decide-and-send-work"],
      "hyperagentic.architect": all,
      "hyperagentic.editor": all,
      "hyperagentic.researcher": ["edit"],
      "hyperagentic.engineer": ["edit"],
      "hyperagentic.implementer": ["edit"],
      "hyperagentic.reviewer": ["edit"],
      "translations.translator": ["translations.publisher", "edit"],
    });
    expect(registry.permissions().permissions.at(-1)?.name).toBe(
      "translations.publish",
    );
  });

  test("are listed by the CLI, with those of an extension", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atelier-agents-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    await mkdir(join(dir, "extensions", "translations"), { recursive: true });
    await Bun.write(
      join(dir, "extensions", "translations", "server.js"),
      `export const playbookBundle = ${JSON.stringify(
        extension("translations", {
          roles: [translator],
        }),
      )};`,
    );
    await cli(dir, "init", "--title", "Payments");
    const text = await cli(dir, "role", "list");
    expect(text.err).toBe("");
    expect(text.out.match(/^From .*:$/gm)).toEqual([
      "From Core:",
      "From hyperagentic:",
      "From translations:",
    ]);
    expect(text.out.match(/^ {2}\S/gm)).toHaveLength(8);
    expect(text.out).toContain("translations.translator: Translations");
    const json = await cli(dir, "role", "list", "--format", "json");
    expect(JSON.parse(json.out).roles[0].id).toBe("assistant");
  }, 20_000);
});

describe("settings of roles", () => {
  async function open() {
    const dir = await mkdtemp(join(tmpdir(), "atelier-settings-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const useCases = openAsSam(dir, new InMemoryEventBus());
    const { id } = await useCases.manageInitiatives.createInitiative({
      title: "A",
    });
    const editor = async () => {
      const own = (await useCases.manageRoles.listRoleSettings())[
        "hyperagentic.editor"
      ];
      if (!own) throw new Error("No editor");
      return own;
    };
    /** Everything that Git could share. */
    const shared = async () => {
      const files = await readdir(dir, { recursive: true });
      const texts = files
        .filter((f) => !f.startsWith(".local") && /\.\w+$/.test(f))
        .map((f) => Bun.file(join(dir, f)).text());
      return (await Promise.all(texts)).join("\n");
    };
    return { dir, useCases, id, editor, shared };
  }

  test("your own model wins and never gets into a shared file", async () => {
    const { useCases, editor, shared } = await open();
    expect(await editor()).toMatchObject({
      settings: { model: "", max: 2, costLimit: 0.25 },
      origins: { model: "default", max: "default" },
    });
    await useCases.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({
        model: "team/model",
        max: 3,
      }),
    );
    await useCases.manageRoles.savePersonalSettings("hyperagentic.editor", {
      model: "my/model",
    });
    expect(await editor()).toMatchObject({
      settings: { model: "my/model", max: 3 },
      shared: { model: "team/model" },
      origins: { model: "yours", max: "shared", thinking: "default" },
    });
    const text = await shared();
    expect(text).toContain("team/model");
    expect(text).not.toContain("my/model");
    await useCases.manageRoles.savePersonalSettings("hyperagentic.editor", {});
    expect((await editor()).settings.model).toBe("team/model");
  });

  test("instructions belong to one agent in one initiative", async () => {
    const { useCases, id, editor } = await open();
    const additionalInstructions = "Write in British English.";
    await useCases.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({
        additionalInstructions,
      }),
    );
    const others = Object.entries(
      await useCases.manageRoles.listRoleSettings(),
    );
    for (const [agent, { settings }] of others) {
      expect(settings.additionalInstructions).toBe(
        agent === "hyperagentic.editor" ? additionalInstructions : "",
      );
    }
    await useCases.manageInitiatives.createInitiative({ title: "B" });
    expect((await editor()).settings.additionalInstructions).toBe("");
    await useCases.manageInitiatives.openInitiative(id);
    expect((await editor()).settings.additionalInstructions).toBe(
      additionalInstructions,
    );
  });

  test("a wrong value in a shared file does not turn off the rest", async () => {
    const { dir, useCases, id, editor } = await open();
    const path = join(
      dir,
      "initiatives",
      id,
      "roles",
      "hyperagentic.editor.json",
    );
    await Bun.write(path, '{"model":"team/model","max":"many","later":1}');
    expect((await editor()).settings).toMatchObject({
      model: "team/model",
      max: 2,
    });
    // What a newer version saved stays in the file.
    await useCases.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({
        min: 1,
      }),
    );
    expect(await Bun.file(path).json()).toMatchObject({ later: 1, min: 1 });
    await expect(
      useCases.manageRoles.changeSharedSettings(
        ["hyperagentic.editor"],
        () => ({ min: 9 }),
      ),
    ).rejects.toThrow("above the maximum");
  });

  test("your own ones keep to a role that got a namespace", async () => {
    const { dir, useCases, editor } = await open();
    const { manageRoles } = useCases;
    await manageRoles.savePersonalSettings("hyperagentic.editor", {
      model: "new",
    });
    const personal = join(dir, ".local/agents/personal.json");
    const [localName] = Object.keys(await Bun.file(personal).json());
    await Bun.write(
      personal,
      JSON.stringify({
        [localName ?? ""]: {
          assistant: { model: "a" },
          editor: { model: "old", thinking: "low" },
          architect: { model: "b" },
          "somebody-elses": { model: "c" },
        },
      }),
    );
    await manageRoles.moveOldNames();
    expect((await editor()).personal).toMatchObject({ model: "old" });
    expect(await Bun.file(personal).json()).toEqual({
      [localName ?? ""]: {
        assistant: { model: "a" },
        "somebody-elses": { model: "c" },
        "hyperagentic.editor": { model: "old", thinking: "low" },
        "hyperagentic.architect": { model: "b" },
      },
    });
  });

  test("say why an agent cannot start", async () => {
    const { useCases, editor } = await open();
    const agent = (await useCases.manageRoles.listRoles()).roles.find(
      (a) => a.id === "hyperagentic.editor",
    );
    if (!agent) throw new Error("No editor");
    const problem = async (offered: readonly string[] | null) =>
      settingsProblem(agent, await editor(), offered);
    expect(await problem(null)).toBe("The editor has no model yet");
    await useCases.manageRoles.changeSharedSettings(
      ["hyperagentic.editor"],
      () => ({
        model: "a",
      }),
    );
    expect(await problem(null)).toBeUndefined();
    expect(await problem(["a"])).toBeUndefined();
    expect(await problem(["b"])).toContain("Choose one for yourself");
    await useCases.manageRoles.savePersonalSettings("hyperagentic.editor", {
      model: "c",
    });
    expect(await problem(["b"])).toContain("which you chose");
  });
});

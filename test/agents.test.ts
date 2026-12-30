import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlaybookRegistry } from "../src/application/extending/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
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
import { createTestUseCases } from "./support/atelier.ts";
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
    [
      "bun",
      "run",
      join(import.meta.dir, "../src/bin.ts"),
      ...args,
      "--workspace",
      dir,
    ],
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
      "architect",
      "researcher",
      "editor",
      "engineer",
      "implementer",
      "reviewer",
    ]);
    for (const agent of catalog.roles) {
      expect(agent.systemInstructions).not.toBe("");
    }
    expect(
      catalog.roles.filter((r) => r.editsProjectFiles).map((r) => r.id),
    ).toEqual(["engineer", "implementer"]);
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
      "editor",
      "editor",
      "implementer",
      "architect",
      "architect",
      "researcher",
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
      playbook: "translations",
    });
    expect(autoRoleFor(catalog, "translate")).toBe("translator");
    expect(registry.roles("other").roles).toHaveLength(1);
  });

  test.each<[string, RoleContribution, string]>([
    [
      "a taken name",
      { roles: [{ ...translator, id: "editor" }] },
      'There is already a role named "editor".',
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
  ])("refuse %s", (_name, roles, message) => {
    const registry = new PlaybookRegistry(EMBEDDED_PLAYBOOK_BUNDLES);
    expect(() => registry.register(extension("bad", roles))).toThrow(message);
    expect(registry.roles(PLAYBOOK).roles).toHaveLength(7);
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
    expect(text.out).toContain("translator: Translations");
    const json = await cli(dir, "role", "list", "--format", "json");
    expect(JSON.parse(json.out).roles[0].id).toBe("assistant");
  }, 20_000);
});

describe("settings of roles", () => {
  async function open() {
    const dir = await mkdtemp(join(tmpdir(), "atelier-settings-"));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const useCases = createTestUseCases(
      new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
      new InMemoryEventBus(),
    );
    const { id } = await useCases.manageInitiatives.createInitiative({
      title: "A",
    });
    const editor = async () => {
      const own = (await useCases.manageRoles.listRoleSettings()).editor;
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
    await useCases.manageRoles.changeSharedSettings(["editor"], () => ({
      model: "team/model",
      max: 3,
    }));
    await useCases.manageRoles.savePersonalSettings("editor", {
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
    await useCases.manageRoles.savePersonalSettings("editor", {});
    expect((await editor()).settings.model).toBe("team/model");
  });

  test("instructions belong to one agent in one initiative", async () => {
    const { useCases, id, editor } = await open();
    const additionalInstructions = "Write in British English.";
    await useCases.manageRoles.changeSharedSettings(["editor"], () => ({
      additionalInstructions,
    }));
    const others = Object.entries(
      await useCases.manageRoles.listRoleSettings(),
    );
    for (const [agent, { settings }] of others) {
      expect(settings.additionalInstructions).toBe(
        agent === "editor" ? additionalInstructions : "",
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
    const path = join(dir, "initiatives", id, "roles", "editor.json");
    await Bun.write(path, '{"model":"team/model","max":"many","later":1}');
    expect((await editor()).settings).toMatchObject({
      model: "team/model",
      max: 2,
    });
    // What a newer version saved stays in the file.
    await useCases.manageRoles.changeSharedSettings(["editor"], () => ({
      min: 1,
    }));
    expect(await Bun.file(path).json()).toMatchObject({ later: 1, min: 1 });
    await expect(
      useCases.manageRoles.changeSharedSettings(["editor"], () => ({ min: 9 })),
    ).rejects.toThrow("above the maximum");
  });

  test("say why an agent cannot start", async () => {
    const { useCases, editor } = await open();
    const agent = (await useCases.manageRoles.listRoles()).roles.find(
      (a) => a.id === "editor",
    );
    if (!agent) throw new Error("No editor");
    const problem = async (offered: readonly string[] | null) =>
      settingsProblem(agent, await editor(), offered);
    expect(await problem(null)).toBe("The editor has no model yet");
    await useCases.manageRoles.changeSharedSettings(["editor"], () => ({
      model: "a",
    }));
    expect(await problem(null)).toBeUndefined();
    expect(await problem(["a"])).toBeUndefined();
    expect(await problem(["b"])).toContain("Choose one for yourself");
    await useCases.manageRoles.savePersonalSettings("editor", { model: "c" });
    expect(await problem(["b"])).toContain("which you chose");
  });
});

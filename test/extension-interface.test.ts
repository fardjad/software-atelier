import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AtelierService } from "../src/application/atelier-service.ts";
import { operationToolName } from "../src/application/extending/index.ts";
import { CORE_UPGRADES } from "../src/application/workspace/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { buildStandaloneExtensions } from "../src/infrastructure/adapters/extensions/standalone-extension-builder.ts";
import {
  clientRegistrations,
  type LoadedWorkspaceExtension,
  listClientExtensions,
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { runRoleCommand } from "../src/infrastructure/commands/role-command.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import exportsBefore from "./support/exports-0.2.0.json";
import { showWithExtension, writeExtension } from "./support/extension.ts";

let dir: string;
let service: AtelierService;
let loaded: readonly LoadedWorkspaceExtension[];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "atelier-interface-"));
  await writeExtension(dir);
  service = new AtelierService(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { playbooks: EMBEDDED_PLAYBOOK_BUNDLES },
  );
  loaded = await loadWorkspaceExtensions(dir);
  registerExtensionPlaybooks(service, loaded);
  await service.createInitiative({ title: "Trial", playbookId: "reviews" });
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("an extension", () => {
  test("is named next to everything that it registered", async () => {
    await service.emitSignal({
      tasks: [
        { action: "check-review", message: "Check" },
        { action: "comment", message: "Read" },
      ],
    });
    const { pages, templates, collections, agents, signals } =
      await service.getSnapshot();
    expect(pages).toMatchObject([{ slug: "review", playbook: "reviews" }]);
    expect(templates).toMatchObject([{ id: "review", playbook: "reviews" }]);
    expect(collections).toMatchObject([
      { id: "reviewers", playbook: "reviews" },
    ]);
    expect(
      agents?.catalog.roles.map((r) => `${r.playbook ?? "core"} ${r.id}`),
    ).toEqual(["core assistant", "reviews moderator"]);
    expect(signals[0]?.tasks.map((t) => t.playbook)).toEqual([
      "reviews",
      undefined,
    ]);
    const claimed = await service.claimNextSignal();
    expect(claimed?.tasks[0]).toMatchObject({
      action: "check-review",
      playbook: "reviews",
    });
    expect((await service.getOutline()).pages[0]).toHaveProperty(
      "playbook",
      "reviews",
    );
  });

  test("is not saved with what it is named next to", async () => {
    const { pages } = await service.getSnapshot();
    const [review] = pages;
    if (!review) throw new Error("There is no page");
    await service.upsertPage({ ...review, body: "More" });
    const page = await Bun.file(
      join(dir, "initiatives/trial/pages/review.md"),
    ).text();
    const signals = await Bun.file(join(dir, ".local/signals.json")).text();
    expect(page).not.toContain("playbook:");
    expect(signals).not.toContain('"playbook"');
  });

  test("has its roles in a group of their own", async () => {
    const text = await runRoleCommand({
      service,
      action: "list",
      args: [],
      enable: undefined,
      disable: undefined,
      json: false,
    });
    expect(text).toContain("From Core:\n  assistant: ");
    expect(text).toContain("From reviews:\n  moderator: Checks reviews.");
  });

  test("brings operations as tools, and keys", async () => {
    const operations = await service.listOperations();
    expect(operations.map(operationToolName)).toEqual([
      "atelier_apply_change_set",
      "reviews_approve_review",
    ]);
    expect(await service.runOperation("approve-review", {})).toHaveProperty(
      "checked",
      ["The review is there"],
    );
    expect(loaded[0]?.module.modelKeys).toHaveProperty("getKey");
  });

  test("is named by the problems that it finds", async () => {
    await service.upsertPage({
      slug: "unfinished",
      phase: "open",
      title: "Unfinished",
      summary: "",
      body: "TODO\n\n```mermaid\nnonsense\n```",
      dependsOn: ["page:missing"],
    });
    const { issues } = await service.validateInitiative();
    const found = new Set(issues.map((i) => i.foundBy));
    expect([...found].sort()).toEqual(["core", "reviews"]);
    await service.deletePage("unfinished");
  });

  test("gives the browser the id of the server, in both ways to build it", async () => {
    const extensions = await listClientExtensions(dir);
    expect(extensions).toMatchObject([
      { id: "reviews", playbookId: "reviews" },
    ]);
    expect(clientRegistrations(extensions, (path) => path)).toContain(
      'registerPlaybookClient({"id":"reviews","playbookId":"reviews"}, ext0',
    );

    const css = (name: string) =>
      Bun.file(
        Bun.resolveSync(`tailwindcss/${name}.css`, import.meta.dir),
      ).text();
    const built = await buildStandaloneExtensions({
      workspaceDir: dir,
      tailwindThemeCss: await css("theme"),
      tailwindUtilitiesCss: await css("utilities"),
    });
    expect(built?.css).toContain("tracking-widest");
    const shown = await showWithExtension(built?.js ?? "", dir);
    expect(shown.page).toContain("Reviewer sam");
    expect(shown.page).toContain("Status of page:review");
    expect(shown.views).toContain("All reviewers");
  });
});

test("the embedded Playbook uses only what every extension can use", async () => {
  const root = join(import.meta.dir, "../src/playbooks");
  const isPublic = [
    "../../client.ts",
    "../../index.ts",
    "../../model/index.ts",
  ].map((path) => join(root, "hyperagentic", path));
  const files = await Array.fromAsync(new Bun.Glob("**/*.{ts,tsx}").scan(root));
  for (const file of files) {
    const path = join(root, file);
    for (const [, from = ""] of readFileSync(path, "utf8").matchAll(
      /(?:from|import) "(\.[^"]+)"/g,
    )) {
      const target = join(dirname(path), from);
      if (target.startsWith(`${root}/`)) continue;
      expect(isPublic, `${file} imports ${from}`).toContain(target);
    }
  }
});

/** The names that a file exports, also from other files. */
function exportsOf(path: string): readonly string[] {
  const code = readFileSync(path, "utf8");
  const other = (from: string) => join(dirname(path), from);
  return [
    ...[...code.matchAll(/^export \* from "(.+?)"/gm)].flatMap(([, from]) =>
      exportsOf(other(from ?? "")),
    ),
    ...[...code.matchAll(/^export (?:type )?\{([^}]*)\}/gm)].flatMap(
      ([, names = ""]) =>
        names
          .split(",")
          .map((n) => n.replace(/^\s*(type )?|\s+$/g, ""))
          .filter(Boolean),
    ),
    ...[
      ...code.matchAll(
        /^export (?:async )?(?:interface|type|const|function|class) (\w+)/gm,
      ),
    ].map(([, name = ""]) => name),
  ];
}

test("the instructions for upgrading have every name that is gone", () => {
  const text = CORE_UPGRADES.map((u) => u.extensions ?? "").join("\n");
  for (const [entry, before] of Object.entries(exportsBefore)) {
    const now = exportsOf(join(import.meta.dir, "..", entry));
    const missing = before.filter(
      (name) => !now.includes(name) && !new RegExp(`\`${name}\\b`).test(text),
    );
    expect(missing, `Names that ${entry} had in version 0.2.0`).toEqual([]);
  }
});

test("the id of an extension cannot stand for Atelier itself", () => {
  for (const id of ["core", "atelier"]) {
    expect(() => service.registerOperations(id, [])).toThrow(
      "stands for Atelier itself",
    );
  }
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  createAtelier,
  createAtelierAppWithExtensions,
} from "software-atelier";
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
import { runRoleCommand } from "../src/infrastructure/web-server/role-command.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import exportsBefore from "./support/exports-0.2.0.json";
import { showWithExtension, writeExtension } from "./support/extension.ts";

let dir: string;
let useCases: UseCases;
let loaded: readonly LoadedWorkspaceExtension[];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "atelier-interface-"));
  await writeExtension(dir);
  useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
  );
  loaded = await loadWorkspaceExtensions(dir);
  registerExtensionPlaybooks(useCases.loadPlaybooks, loaded);
  await useCases.manageInitiatives.createInitiative({
    title: "Trial",
    playbookId: "reviews",
  });
});
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("an extension", () => {
  test("type-checks outside the repository and changes the initiative named in its route", async () => {
    const workspace = await mkdtemp(
      join(tmpdir(), "atelier-external-extension-"),
    );
    try {
      const root = join(import.meta.dir, "..");
      await writeExtension(workspace);
      await mkdir(join(workspace, "node_modules"));
      await symlink(
        root,
        join(workspace, "node_modules/software-atelier"),
        "dir",
      );
      const result = Bun.spawnSync({
        cmd: [
          process.execPath,
          "--no-env-file",
          join(root, "node_modules/typescript/bin/tsc"),
          "--noEmit",
          "--strict",
          "--skipLibCheck",
          "--target",
          "ESNext",
          "--module",
          "Preserve",
          "--jsx",
          "react-jsx",
          "--allowImportingTsExtensions",
          "--types",
          "bun",
          "--typeRoots",
          join(root, "node_modules/@types"),
          "extensions/review-folder/server.ts",
        ],
        cwd: workspace,
      });
      expect(
        result.exitCode,
        result.stdout.toString() + result.stderr.toString(),
      ).toBe(0);

      const extensions = await loadWorkspaceExtensions(workspace);
      const reviews = extensions[0]?.module.playbookBundle;
      if (!reviews) throw new Error("Missing reviews Playbook");
      const playbooks = [reviews];
      const repo = new FilesystemRepository(workspace, playbooks);
      const events = new InMemoryEventBus();
      const { manageInitiatives } = createTestUseCases(repo, events, {
        playbooks,
      });
      await manageInitiatives.createInitiative({
        title: "Trial",
        playbookId: "reviews",
      });
      await manageInitiatives.createInitiative({
        title: "Other",
        playbookId: "reviews",
      });
      await manageInitiatives.openInitiative("other");
      const { app } = await createAtelierAppWithExtensions({
        repo,
        events,
        atelierOptions: { playbooks },
        workspaceDir: workspace,
        port: 0,
        selfDev: false,
        extensions,
      });
      const res = await app.request(
        "/api/initiatives/trial/playbooks/reviews/reviewer/sam",
        { method: "POST" },
      );
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        id: "sam",
        initiative: "trial",
      });

      const atelier = createAtelier(repo, events, { playbooks });
      expect(await atelier.getRecord("reviewers", "sam")).toBeNull();
      await manageInitiatives.openInitiative("trial");
      expect((await atelier.getRecord("reviewers", "sam"))?.data).toMatchObject(
        {
          initiative: "trial",
        },
      );
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  test("is named next to everything that it registered", async () => {
    await useCases.sendSignal.send({
      tasks: [
        { action: "check-review", message: "Check" },
        { action: "comment", message: "Read" },
      ],
    });
    const { pages, templates, collections, agents, signals } =
      await useCases.readSnapshot.getSnapshot();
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
    const claimed = await useCases.claimTasks.claimNext();
    expect(claimed?.tasks[0]).toMatchObject({
      action: "check-review",
      playbook: "reviews",
    });
    expect((await useCases.readContent.getOutline()).pages[0]).toHaveProperty(
      "playbook",
      "reviews",
    );
  });

  test("is not saved with what it is named next to", async () => {
    const { pages } = await useCases.readSnapshot.getSnapshot();
    const [review] = pages;
    if (!review) throw new Error("There is no page");
    await useCases.savePage.upsertPage({ ...review, body: "More" });
    const page = await Bun.file(
      join(dir, "initiatives/trial/pages/review.md"),
    ).text();
    const signals = await Bun.file(join(dir, ".local/signals.json")).text();
    expect(page).not.toContain("playbook:");
    expect(signals).not.toContain('"playbook"');
  });

  test("has its roles in a group of their own", async () => {
    const text = await runRoleCommand({
      useCases,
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
    const operations = await useCases.listContributions.listOperations();
    expect(operations.map(operationToolName)).toEqual([
      "atelier_apply_change_set",
      "reviews_approve_review",
    ]);
    expect(
      await useCases.runOperation.runOperation("approve-review", {}),
    ).toHaveProperty("checked", ["The review is there"]);
    expect(loaded[0]?.module.modelKeys).toHaveProperty("getKey");
  });

  test("is named by the problems that it finds", async () => {
    await useCases.savePage.upsertPage({
      slug: "unfinished",
      phase: "open",
      title: "Unfinished",
      summary: "",
      body: "TODO\n\n```mermaid\nnonsense\n```",
      dependsOn: ["page:missing"],
    });
    const { issues } = await useCases.validate.validateInitiative();
    const found = new Set(issues.map((i) => i.foundBy));
    expect([...found].sort()).toEqual(["core", "reviews"]);
    await useCases.savePage.deletePage("unfinished");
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
    "../../application/index.ts",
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
    expect(() => useCases.loadPlaybooks.registerOperations(id, [])).toThrow(
      "stands for Atelier itself",
    );
  }
});

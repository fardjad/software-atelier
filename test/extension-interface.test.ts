import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { operationToolName } from "../src/application/extending/index.ts";
import { CORE_UPGRADES } from "../src/application/workspace/index.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { buildExtensions } from "../src/infrastructure/adapters/extensions/browser-bundle.ts";
import {
  type LoadedWorkspaceExtension,
  listClientExtensions,
  registerExtensionPlaybooks,
} from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { runRoleCommand } from "../src/infrastructure/web-server/role-command.ts";
import { loadExtensions, testApprovals } from "./support/allowed-extensions.ts";
import type { UseCases } from "./support/atelier.ts";
import exportsBefore from "./support/exports-0.2.0.json";
import { writeExtension } from "./support/extension.ts";
import { appOfSam } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { newWorkspace, savedFile } from "./support/workspace.ts";

let dir: string;
let events: InMemoryEventBus;
let useCases: UseCases;
let loaded: readonly LoadedWorkspaceExtension[];

beforeAll(async () => {
  dir = newWorkspace();
  await writeExtension(dir);
  events = new InMemoryEventBus();
  useCases = openAsSam(dir, events);
  loaded = await loadExtensions(dir);
  registerExtensionPlaybooks(useCases.loadPlaybooks, loaded);
  await useCases.manageInitiatives.createInitiative({
    title: "Trial",
    playbookId: "reviews",
  });
});

describe("an extension", () => {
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
    ).toEqual(["core assistant", "reviews reviews.moderator"]);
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
    const page = await savedFile(
      dir,
      "initiatives/trial/pages/review.md",
    ).text();
    const signals = await savedFile(dir, ".local/signals.json").text();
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
    expect(text).toContain(
      "From reviews:\n  reviews.moderator: Checks reviews.",
    );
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
    await useCases.deletePages.deletePages({ pages: ["unfinished"] });
  });

  test("changes the initiative that is named in its route, and not the open one", async () => {
    const { manageInitiatives, readContent } = useCases;
    const title = "Other";
    await manageInitiatives.createInitiative({ title, playbookId: "reviews" });
    const { app } = await appOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
      extensions: loaded,
    });
    await manageInitiatives.openInitiative("other");
    const answer = await app.request(
      "/api/initiatives/trial/playbooks/reviews/reviewer/sam",
      { method: "POST" },
    );
    expect(answer.status).toBe(201);
    expect(await answer.json()).toMatchObject({ initiative: "trial" });
    expect(await readContent.getRecord("reviewers", "sam")).toBeNull();
    await manageInitiatives.openInitiative("trial");
    const saved = await readContent.getRecord("reviewers", "sam");
    expect(saved?.data).toMatchObject({ initiative: "trial" });
  });

  test("gives the browser the id of the server", async () => {
    const extensions = await listClientExtensions(dir, testApprovals(dir));
    expect(extensions).toMatchObject([
      { id: "reviews", playbookId: "reviews" },
    ]);
    const build = () =>
      buildExtensions({
        workspaceDir: dir,
        approvals: testApprovals(dir),
        // Classes of Atelier, a variable, and a word that is no class.
        clientJs: '"md:p-4 w-[13px] 2xl:w-1/2 --color-red-500 nothing"',
      });
    const built = await build();
    expect(built?.js).toContain(
      'registerPlaybookClient({"id":"reviews","playbookId":"reviews"}',
    );
    expect(built?.css).toContain("tracking-widest");
    for (const part of ["\\32 xl", "13px", "--color-red-500"]) {
      expect(built?.css).toContain(part);
    }
    // The next build tries only the words of Atelier that were classes.
    expect((await build())?.css).toBe(built?.css ?? "");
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
      if (target.startsWith(root + sep)) continue;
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

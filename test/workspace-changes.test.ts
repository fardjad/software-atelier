/** The files of a change are collected, so that they can be saved together. */
import { describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  type CollectedChange,
  type CommitChange,
  WorkspaceFiles,
} from "../src/infrastructure/adapters/persistence/workspace-files.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { newWorkspace } from "./support/workspace.ts";

const isThere = (path: string) => testDisk.kind(path) !== null;
const write = async (path: string, content: string) => {
  await testDisk.makeFolder(dirname(path));
  await testDisk.write(path, content);
};

/** Saves one file after the other, without what recovers from a crash in between. */
const commit: CommitChange = async ({ files }) => {
  for (const { path, content } of files) {
    if (content === null) await testDisk.removeTree(path);
    else await write(path, content);
  }
};

/** The files of a workspace whose changes are saved with this. */
const files = (commit?: CommitChange) =>
  new WorkspaceFiles(commit, undefined, testDisk);

/** Fails at one of the writes and deletions, counted from 1. */
class FailingFiles extends WorkspaceFiles {
  steps = 0;
  failAt = 0;

  constructor(commit: CommitChange) {
    super(commit, undefined, testDisk);
  }

  #step(): void {
    this.steps += 1;
    if (this.steps === this.failAt) throw new Error("The disk is full.");
  }

  override async write(path: string, content: string): Promise<void> {
    this.#step();
    await super.write(path, content);
  }

  override async remove(path: string): Promise<void> {
    this.#step();
    await super.remove(path);
  }
}

function open(dir: string, files?: WorkspaceFiles) {
  const repo = new FilesystemRepository(
    dir,
    EMBEDDED_PLAYBOOK_BUNDLES,
    files,
    testDisk,
  );
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(repo, events);
  const published: string[] = [];
  events.subscribe((event) => {
    if (event.type === "workspace-updated") published.push(event.reason);
  });
  return { repo, events, useCases, published };
}

/** Every file and folder with its content, by its path in the workspace. */
async function contentOf(
  dir: string,
  folder = "",
): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  for (const name of (await testDisk.list(join(dir, folder))).sort()) {
    const path = join(folder, name);
    if (testDisk.isFolder(join(dir, path))) {
      Object.assign(found, { [path]: "a folder" }, await contentOf(dir, path));
    } else found[path] = await testDisk.read(join(dir, path));
  }
  return found;
}

const page = (slug: string, body: string) => ({
  slug,
  phase: "discuss",
  pageType: "note",
  title: slug,
  summary: "",
  body,
});

const record = (id: string, title: string) => ({
  id,
  collection: "notes",
  data: { title },
  updatedAt: new Date().toISOString(),
});

/**
 * The initiative "a" has settled pages, a plan, and something in every place on this machine.
 * "other" is open.
 */
async function setup() {
  const dir = newWorkspace();
  const { repo, useCases } = open(dir);
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const { slug } of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.deletePages.deletePages({ pages: [slug] });
  }
  await useCases.savePage.upsertPage(page("built", "It is built."));
  await useCases.savePage.upsertPage({
    ...page("left", "See [this](page:built)."),
    dependsOn: ["built"],
  });
  await useCases.savePage.upsertPage({
    ...page("the-plan", "What to do."),
    phase: "plan",
    pageType: "executable-plan",
  });
  await useCases.saveRecord.upsertRecord("plan", {
    title: "P",
    steps: [{ id: "a", title: "A", status: "done", carriesOut: ["built"] }],
  });
  await useCases.reconcile.markArtifactsReconciled();
  await repo.saveRecord("notes", record("old", "Before"));
  await repo.saveRecord("notes", record("gone", "Here"));

  const { localName } = (await repo.findInitiative("a")) ?? { localName: "" };
  await useCases.sendSignal.send({
    tasks: [{ action: "comment", message: "Do" }],
  });
  const claimed = await useCases.claimTasks.claimNext();
  const taskId = claimed?.tasks[0]?.id ?? "";
  const claimId = claimed?.claimId ?? "";
  await useCases.finishTasks.finish({
    taskIds: [taskId],
    claimId,
    result: "done",
    summary: "Done",
  });
  await useCases.manageExternalAgents.announceExternalAgent({
    id: "claude-code",
    name: "Claude Code",
    initiativeId: "a",
  });
  await useCases.manageInstances.setActiveAgents(localName, {
    roles: [],
    instances: [],
  });
  await useCases.manageModelKeys.changeSavedKeys(localName, { add: ["a/key"] });
  await useCases.manageRoles.savePersonalSettings("hyperagentic.architect", {});
  const agents = join(dir, ".local", "agents");
  const local = [
    join(agents, "runs", localName, "run-1.json"),
    join(agents, "usage", `${localName}.jsonl`),
    join(agents, "outputs", localName, "task", "output.txt"),
    join(agents, "changes", `initiative-${localName}.index`),
    join(agents, "changes", "tasks", `${taskId}.json`),
    join(agents, "changes", "claims", `${claimId}.json`),
  ];
  for (const path of local) await write(path, "{}\n");

  await useCases.manageInitiatives.createInitiative({ title: "Other" });
  return { dir, localName, local };
}

const CHANGES: ReadonlyArray<
  readonly [
    string,
    (useCases: UseCases) => Promise<unknown>,
    (useCases: UseCases) => Promise<void>,
  ]
> = [
  [
    "closing an iteration",
    (useCases) =>
      useCases.contentChanges.inInitiative("a", () =>
        useCases.archive.archive({
          pages: ["built", "the-plan"],
          summary: "Done",
        }),
      ),
    (useCases) =>
      useCases.contentChanges.inInitiative("a", async () => {
        const { pages, iterations } = await useCases.readSnapshot.getSnapshot();
        expect(pages.map((p) => [p.slug, p.dependsOn])).toEqual([
          ["left", undefined],
        ]);
        expect(iterations).toHaveLength(1);
      }),
  ],
  [
    "saving a change set",
    (useCases) =>
      useCases.contentChanges.inInitiative("a", async () => {
        const left = (await useCases.readSnapshot.getSnapshot()).pages.find(
          (p) => p.slug === "left",
        );
        return useCases.runOperation.runOperation("apply-change-set", {
          pages: [
            { slug: "left", revision: left?.revision, body: "Changed." },
            { slug: "new", phase: "discuss", title: "New", body: "New." },
          ],
        });
      }),
    (useCases) =>
      useCases.contentChanges.inInitiative("a", async () => {
        expect((await useCases.readContent.getPage("left"))?.body).toBe(
          "Changed.",
        );
        expect((await useCases.readContent.getPage("new"))?.body).toBe("New.");
      }),
  ],
  [
    "creating an initiative",
    (useCases) =>
      useCases.manageInitiatives.createInitiative({ title: "Third" }),
    async (useCases) => {
      expect(await useCases.manageInitiatives.getOpenInitiativeId()).toBe(
        "third",
      );
      await useCases.checkVersions.checkVersions();
    },
  ],
  [
    "deleting an initiative",
    (useCases) => useCases.manageInitiatives.deleteInitiative("a"),
    async (useCases) => {
      const left = await useCases.manageInitiatives.listInitiatives();
      expect(left.map((i) => i.id)).toEqual(["other"]);
    },
  ],
];

describe("a collected change", () => {
  test.each(CHANGES)(
    "%s saves nothing if its last step fails",
    async (_name, change, isSaved) => {
      const { dir } = await setup();
      const before = await contentOf(dir);
      const counting = new FailingFiles(async () => {});
      await change(open(dir, counting).useCases);
      expect(await contentOf(dir)).toEqual(before);

      const failing = new FailingFiles(commit);
      failing.failAt = counting.steps;
      const failed = open(dir, failing);
      await expect(change(failed.useCases)).rejects.toThrow("disk is full");
      expect(await contentOf(dir)).toEqual(before);
      expect(failed.published).toEqual([]);

      const saved = open(dir, files(commit));
      await change(saved.useCases);
      await isSaved(open(dir).useCases);
      expect(saved.published).toContain("workspace-updated");
    },
  );

  test("reads what it saved, while everybody else reads the old files", async () => {
    const { dir } = await setup();
    const { repo, useCases, events, published } = open(dir, files(commit));
    const newPage = join(dir, "initiatives", "a", "pages", "new.md");
    const savedBeforeEvent: boolean[] = [];
    events.subscribe(() => savedBeforeEvent.push(isThere(newPage)));
    const look = () =>
      useCases.contentChanges.inInitiative("a", async () => ({
        pages: (await repo.listPages()).map((p) => [p.slug, p.body]),
        records: (await repo.listRecords("notes")).map((r) => [
          r.id,
          r.data.title,
        ]),
        old: (await repo.getRecord("notes", "old"))?.data.title,
        gone: (await repo.getRecord("notes", "gone"))?.data.title,
        collections: await repo.listCollectionNames(),
      }));
    const before = await look();

    const inside = Promise.withResolvers<Awaited<ReturnType<typeof look>>>();
    const go = Promise.withResolvers<void>();
    const change = useCases.contentChanges.inInitiative("a", () =>
      useCases.store.runExclusive(async () => {
        await useCases.savePage.upsertPage(page("new", "New."));
        await useCases.savePage.upsertPage(page("left", "Changed."));
        await useCases.deletePages.deletePages({ pages: ["built"] });
        await repo.saveRecord("notes", record("old", "After"));
        await repo.saveRecord("others", record("first", "Added"));
        await repo.deleteRecord("notes", "gone");
        inside.resolve(await look());
        await go.promise;
      }),
    );
    const seen = await Promise.race([inside.promise, change.then(() => null)]);

    expect(seen?.pages.map(([slug]) => slug)).toEqual([
      "left",
      "new",
      "the-plan",
    ]);
    expect(seen?.records).toEqual([["old", "After"]]);
    expect([seen?.old, seen?.gone]).toEqual(["After", undefined]);
    expect(seen?.collections).toEqual(["notes", "others", "plan"]);
    expect(await look()).toEqual(before);
    expect(published).toEqual([]);

    go.resolve();
    await change;
    expect(await look()).toEqual(seen as Awaited<ReturnType<typeof look>>);
    expect(savedBeforeEvent).not.toBeEmpty();
    expect(savedBeforeEvent).not.toContain(false);
  });

  test("of a deletion has the keys to remove and everything about the initiative", async () => {
    const { dir, localName, local } = await setup();
    const changes: CollectedChange[] = [];
    const { useCases } = open(
      dir,
      files(async (change) => {
        changes.push(change);
        await commit(change);
      }),
    );
    await useCases.manageInitiatives.deleteInitiative("a");

    expect(changes).toHaveLength(1);
    const deleted = changes[0]?.files.flatMap((f) =>
      f.content === null ? [f.path] : [],
    );
    expect(deleted).toEqual(expect.arrayContaining(local));
    const record = changes[0]?.files.find((f) =>
      f.path.endsWith("deleted-initiatives.json"),
    );
    expect(JSON.parse(record?.content ?? "")).toEqual({
      [localName]: ["a/key"],
    });
    const naming: string[] = [];
    for (const [path, content] of Object.entries(await contentOf(dir))) {
      if (path.includes(localName) || content.includes(localName)) {
        naming.push(path);
      }
    }
    expect(naming).toEqual([
      join(".local", "agents", "deleted-initiatives.json"),
    ]);
    expect(isThere(join(dir, "initiatives", "a"))).toBe(false);
  });

  test("does not take folders that a deletion left behind for an initiative", async () => {
    const { dir } = await setup();
    const { useCases } = open(dir, files(commit));
    await useCases.manageInitiatives.deleteInitiative("a");
    await testDisk.makeFolder(join(dir, "initiatives", "a", "pages"));

    const left = await useCases.manageInitiatives.listInitiatives();
    expect(left.map((i) => i.id)).toEqual(["other"]);
    expect(
      (await useCases.manageInitiatives.createInitiative({ title: "A" })).id,
    ).toBe("a");
  });
});

test("without a way to commit, every file is saved at once", async () => {
  const { dir } = await setup();
  const { useCases, published } = open(dir, files());
  await useCases.store.runExclusive(async () => {
    await useCases.savePage.upsertPage(page("new", "New."));
    const saved = join(dir, "initiatives", "other", "pages", "new.md");
    expect(isThere(saved)).toBe(true);
    expect(published).toEqual(["page-updated"]);
  });
});

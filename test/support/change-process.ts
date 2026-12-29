/**
 * Saves a change in a process of its own, so that a test can kill it. It prints each file that it
 * replaces or deletes, as its path in the workspace.
 */
import { basename, relative } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  DISK,
  type Disk,
} from "../../src/infrastructure/adapters/persistence/unfinished-change.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { createTestUseCases } from "./atelier.ts";
import { MANY, manyPage } from "./many-pages.ts";

const [action = "", dir = "", stop = ""] = process.argv.slice(2);

const die = () => process.kill(process.pid, "SIGKILL");

/** A number stops after so many replacements, and `journal` while the change is written down. */
const stopAfter =
  stop === "journal" || action === "save-often"
    ? Number.NaN
    : Number(stop || Number.NaN);
let replaced = 0;

const isData = (path: string) =>
  !["unfinished-change.json", "generation"].includes(basename(path));

async function replacement(path: string, run: () => Promise<void>) {
  if (!isData(path)) return run();
  if (replaced === stopAfter) die();
  await run();
  replaced += 1;
  if (action !== "save-often") console.log(relative(dir, path));
  if (replaced === stopAfter) die();
}

const disk: Disk = {
  rename: (from, to) => replacement(to, () => DISK.rename(from, to)),
  unlink: (path) => replacement(path, () => DISK.unlink(path)),
  fsync: async (path) => {
    await DISK.fsync(path);
    if (stop === "journal" && basename(path).startsWith("unfinished-change")) {
      die();
    }
  },
};

const repo = new FilesystemRepository(
  dir,
  EMBEDDED_PLAYBOOK_BUNDLES,
  undefined,
  disk,
);
const useCases = createTestUseCases(repo, new InMemoryEventBus());

const page = (slug: string) => ({
  slug,
  phase: "discuss",
  title: slug,
  summary: "",
  body: "New.",
});

if (action === "save") {
  await useCases.contentChanges.inInitiative("a", () =>
    useCases.store.runExclusive(async () => {
      for (const slug of ["one", "two", "three"]) {
        await useCases.savePage.upsertPage(page(slug));
      }
      await useCases.savePage.deletePage("gone");
    }),
  );
} else if (action === "save-often") {
  // The third argument is the number of rounds, and each round replaces the same pages.
  for (let round = 1; round <= Number(stop); round++) {
    await Bun.sleep(round % 11);
    await repo.runInInitiative("a", () =>
      repo.runExclusive(async () => {
        for (let i = 0; i < MANY; i++) {
          await repo.savePage(manyPage(i, `Round ${round}.`));
        }
      }),
    );
  }
} else if (action === "incorporate") {
  await useCases.contentChanges.inInitiative("a", async () => {
    const decision = await useCases.readContent.getRecord("decisions", "dec-a");
    const one = await useCases.readContent.getPage("one");
    await useCases.runOperation.runOperation("incorporate-decision", {
      decision: "dec-a",
      revision: decision?.revision,
      pages: [{ slug: "one", revision: one?.revision, body: "New." }],
    });
  });
} else if (action === "delete-initiative") {
  await useCases.manageInitiatives.deleteInitiative("a");
} else {
  // Only repairs what another process left.
  await useCases.checkVersions.checkVersions();
}

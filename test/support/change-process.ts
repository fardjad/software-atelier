/**
 * Saves a change, or repairs the one that is there, in a process of its own that kills itself after
 * so many files. It prints each file that it replaces or deletes.
 */
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { DISK } from "../../src/infrastructure/adapters/persistence/disk.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { createTestUseCases } from "./atelier.ts";
import { endingDisk, savePages } from "./interrupted-change.ts";

const [action, dir = "", stop] = process.argv.slice(2);
const disk = endingDisk(DISK, dir, stop ? Number(stop) : undefined, {
  end: () => process.kill(process.pid, "SIGKILL"),
  replaced: (path) => console.log(path),
});
const useCases = createTestUseCases(
  new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES, undefined, disk),
  new InMemoryEventBus(),
);
if (action === "save") await savePages(useCases);
else await useCases.checkVersions.checkVersions();

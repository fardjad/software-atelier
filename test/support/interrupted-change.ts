/** A disk that ends a program in the middle of a change, as a crash or a power cut would. */
import { basename, relative } from "node:path";
import type { Disk } from "../../src/infrastructure/adapters/persistence/disk.ts";
import type { UseCases } from "./atelier.ts";

/** Saves a change of several files: three pages, a deletion, and what drifted. */
export const savePages = (useCases: UseCases) =>
  useCases.contentChanges.inInitiative("a", () =>
    useCases.store.runExclusive(async () => {
      for (const slug of ["one", "two", "three"]) {
        await useCases.savePage.upsertPage({
          slug,
          phase: "discuss",
          title: slug,
          summary: "",
          body: "New.",
        });
      }
      await useCases.deletePages.deletePages({ pages: ["gone"] });
    }),
  );

/** After so many replaced or deleted files, or while the whole change is written down. */
export type StopAt = number | "journal" | undefined;

const isData = (path: string) =>
  !["unfinished-change.json", "generation"].includes(basename(path));

/** `end` ends the program, so it never returns. `replaced` hears of each file that got its content. */
export function endingDisk(
  disk: Disk,
  dir: string,
  at: StopAt,
  { end, replaced }: { end: () => void; replaced: (path: string) => void },
): Disk {
  let count = 0;
  const replacement = async (path: string, run: () => Promise<void>) => {
    if (!isData(path)) return run();
    if (count === at) end();
    await run();
    count += 1;
    replaced(relative(dir, path));
    if (count === at) end();
  };
  return {
    ...disk,
    rename: (from, to) => replacement(to, () => disk.rename(from, to)),
    unlink: (path) => replacement(path, () => disk.unlink(path)),
    fsync: async (path) => {
      await disk.fsync(path);
      if (at === "journal" && basename(path).startsWith("unfinished-change")) {
        end();
      }
    },
  };
}

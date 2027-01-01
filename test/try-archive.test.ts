/** The script that checks on a copy whether an archived chain comes back whole. */
import { expect, test } from "bun:test";
import { tryArchive } from "../scripts/try-archive.ts";
import type { CollectionRecord, Iteration, Page } from "../src/model/index.ts";
import { artifactsOf } from "../src/playbooks/hyperagentic/model/chains/index.ts";
import { measuredOnce, setup, step } from "./support/chains.ts";
import { temporaryFolder } from "./support/memory-disk.ts";
import { diskOf, everyText, repositoryOf } from "./support/workspace.ts";

type Repository = ReturnType<typeof repositoryOf>;

/**
 * Archives a chain that had everything, with a page that loses its link to it, and tries it. The
 * iteration and what saves the copy can be changed first.
 */
async function tried({
  change = (iteration) => iteration,
  damage = () => {},
}: {
  readonly change?: (iteration: Iteration) => Iteration;
  readonly damage?: (repository: Repository) => void;
}) {
  const all = await setup();
  await all.page("faster", "impact", "impact", ["a"]);
  await all.useCases.saveRecord.upsertRecord(
    "measures",
    { page: "faster", name: "Speed", ...measuredOnce("Fast") },
    "speed",
  );
  await all.page("detail", "discuss", "note", ["about-a"]);
  await all.plan([step("s", ["a"])]);
  await all.settle();
  const iteration = await all.useCases.archive.archive({ pages: ["a"] });
  await all.repository.saveIteration(change(iteration));

  const workspaceDir = all.repository.dir;
  const disk = diskOf(workspaceDir);
  const folder = await temporaryFolder();
  const before = await everyText(workspaceDir);
  const trial = await tryArchive({
    ...{ workspaceDir, folder, disk },
    open: (dir) => {
      const repository = repositoryOf(dir, undefined, disk);
      damage(repository);
      return repository;
    },
  });
  expect(await everyText(workspaceDir)).toEqual(before);
  expect(await disk.list(folder)).toEqual([]);
  return trial;
}

/** Changes what is saved, from this time on. */
function losesFrom(
  time: number,
  method: "saveRecord" | "savePage",
  lose: (saved: never) => unknown,
) {
  return (repository: Repository) => {
    const save = repository[method].bind(repository) as (
      ...args: unknown[]
    ) => Promise<void>;
    let count = 0;
    const changed = async (...args: unknown[]) => {
      const next = lose(args.at(-1) as never);
      if (next !== undefined) count += 1;
      const isLost = next !== undefined && count >= time;
      await save(...args.slice(0, -1), isLost ? next : args.at(-1));
    };
    Object.assign(repository, { [method]: changed });
  };
}

const withoutResults = ({ collection, data, ...record }: CollectionRecord) =>
  collection === "measures"
    ? { ...record, collection, data: { ...data, results: [] } }
    : undefined;
/** Only a page that gets the link back counts, and not one that loses it in the archive. */
const withoutLink = (page: Page) =>
  page.slug === "detail" && page.dependsOn?.length
    ? { ...page, dependsOn: [] }
    : undefined;

test("finds no difference if everything comes back, and leaves nothing behind", async () => {
  expect(await tried({})).toEqual({
    ...{ chain: "a", iteration: 1, differences: [] },
  });
});

test.each([
  [
    "a result is lost the first time",
    { damage: losesFrom(1, "saveRecord", withoutResults) },
    'The measure "Speed" lost 1 results',
  ],
  [
    "a result is lost the second time",
    { damage: losesFrom(2, "saveRecord", withoutResults) },
    "After the second time, the measures are different",
  ],
  [
    "a link is lost the first time",
    { damage: losesFrom(1, "savePage", withoutLink) },
    'The page "detail" lost its link to about-a',
  ],
  [
    "a link is lost the second time",
    { damage: losesFrom(2, "savePage", withoutLink) },
    "After the second time, the links are different",
  ],
  [
    "the chain is not ready",
    {
      change: (iteration: Iteration) => {
        const { plan } = artifactsOf(iteration);
        const steps = plan?.steps.concat({
          ...{ id: "t", title: "T", description: "", carriesOut: ["a"] },
        });
        return {
          ...iteration,
          artifacts: { ...iteration.artifacts, plan: { ...plan, steps } },
        };
      },
    },
    'The chain "a" is not ready: No steps in the plan yet',
  ],
])("names the difference if %s", async (_what, broken, text) => {
  expect((await tried(broken)).differences).toContain(text);
});

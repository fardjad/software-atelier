/**
 * Checks on a copy of a workspace that an archived chain comes back whole. It brings the newest one
 * that had everything back, archives it, and brings it back again. Then it prints each difference,
 * and how many there are. It starts no server, and never changes the original.
 *
 *   bun scripts/try-archive.ts [--workspace <dir>] [--initiative <name>]
 */
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  DISK,
  type Disk,
} from "../src/infrastructure/adapters/persistence/disk.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  createUseCases,
  type UseCases,
} from "../src/infrastructure/shared/atelier.ts";
import {
  type Iteration,
  listIterationPages,
  type Page,
  type RemovedLinks,
} from "../src/model/index.ts";
import {
  type ArchivedChain,
  artifactsOf,
  chainsOf,
  missingIn,
} from "../src/playbooks/hyperagentic/model/chains/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";

/** What the copy needs of the files that are only on this machine. None of them has a key. */
const LOCAL_FILES = ["versions.json", "workspace-id", "recovery.json"];
const COMPARED_FOR_DRIFT = "dependencies.json";

const basis = { kind: "quote", quote: "A trial on a copy" };

export interface ArchiveTrial {
  /** The problem of the chain, and the number of its iteration. */
  readonly chain: string;
  readonly iteration: number;
  readonly differences: readonly string[];
}

/** Copies a workspace without secrets, the address of a server, and the work of agents. */
async function copyWorkspace(from: string, to: string, disk: Disk) {
  const copy = async (path: string, wanted: (name: string) => boolean) => {
    for (const name of await disk.list(join(from, path))) {
      if (name.startsWith(".env") || !wanted(name)) continue;
      const own = join(path, name);
      const kind = disk.kind(join(from, own));
      if (kind === "folder") await copy(own, wanted);
      if (kind !== "file") continue;
      await disk.makeFolder(join(to, path));
      await disk.write(join(to, own), await disk.read(join(from, own)));
    }
  };
  await copy("", (name) => name !== ".local");
  await copy(".local", (name) => LOCAL_FILES.includes(name));
  await copy(join(".local", "initiatives"), (name) =>
    name.includes(".") ? name === COMPARED_FOR_DRIFT : true,
  );
}

/** Whether nothing was missing. Older iterations do not say it, so its content has to. */
function hadEverything(iteration: Iteration, chain: ArchivedChain): boolean {
  const { measures = [] } = artifactsOf(iteration);
  const pages = listIterationPages(iteration);
  const isInPhase = (phase: string) =>
    pages.some((p) => p.phase === phase && chain.pages.includes(p.slug));
  return (
    !iteration.reasons?.some((r) => r.page === chain.problem) &&
    isInPhase("discuss") &&
    chain.decisions.some((d) => d.status !== "proposed") &&
    chain.steps.length > 0 &&
    (chain.needsModel === false || isInPhase("model")) &&
    (chain.needsImpact === false ||
      measures.some((m) => chain.pages.includes(m.page)))
  );
}

/** What is there of a chain now, without what changes each time. */
async function stateOf(useCases: UseCases, slugs: readonly string[]) {
  const { pages, records, drift, iterations, templates } =
    await useCases.readSnapshot.getSnapshot();
  const own = new Set(slugs);
  const recordsOf = (collection: string, field: string) =>
    (records[collection] ?? [])
      .filter((r) => own.has(String(r.data[field])))
      .map(({ data: { updatedAt: _, ...data } }) => data)
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const named = (page: Pick<Page, "dependsOn" | "parentSlug">) =>
    [...(page.dependsOn ?? []), page.parentSlug ?? ""]
      .map((name) => name.replace(/^page:/, ""))
      .filter((name) => own.has(name));
  return {
    pages: Object.fromEntries(
      pages
        .filter((p) => own.has(p.slug))
        .map(({ revision: _, playbook: _playbook, ...p }) => [p.slug, p]),
    ),
    links: Object.fromEntries(
      pages.filter((p) => !own.has(p.slug)).map((p) => [p.slug, named(p)]),
    ),
    measures: recordsOf("measures", "page"),
    grillings: recordsOf("grillings", "page"),
    drifted: drift.nodes.filter((n) => n.drifted).map((n) => n.id),
    chains: chainsOf({ pages, records, drift, iterations, templates }),
  };
}

type State = Awaited<ReturnType<typeof stateOf>>;

const isEqual = (a: unknown, b: unknown) => Bun.deepEquals(a, b);

/** What an iteration had that did not come back. */
function lostFrom(
  iteration: Iteration,
  slugs: readonly string[],
  now: State,
): readonly string[] {
  const { measures = [], grillings = [] } = artifactsOf(iteration);
  const differences: string[] = [];
  for (const old of listIterationPages(iteration)) {
    if (!slugs.includes(old.slug)) continue;
    const { copy, ...page } = old;
    const found = now.pages[old.slug];
    if (!found) differences.push(`The page "${old.slug}" did not come back`);
    if (!found || copy) continue;
    const changed = Object.entries(page)
      .filter(([key, value]) => !isEqual(Reflect.get(found, key), value))
      .map(([key]) => key);
    if (changed.length > 0) {
      differences.push(
        `The page "${old.slug}" has another ${changed.join(", ")}`,
      );
    }
  }
  for (const measure of measures.filter((m) => slugs.includes(m.page))) {
    const found = now.measures.find((m) => m.id === measure.id);
    const results = (found?.results ?? []) as readonly unknown[];
    const lost = measure.results.filter(
      (old) => !results.some((r) => isEqual(r, old)),
    );
    if (!found || lost.length > 0) {
      differences.push(
        `The measure "${measure.name}" lost ${found ? `${lost.length} results` : "everything"}`,
      );
    }
  }
  for (const { page } of grillings.filter((g) => slugs.includes(g.page))) {
    if (!now.grillings.some((g) => g.page === page)) {
      differences.push(`The grilling of "${page}" did not come back`);
    }
  }
  const names = ({ dependsOn = [], parentSlug }: RemovedLinks) =>
    [...dependsOn.map((d) => d.replace(/^page:/, "")), parentSlug ?? ""].filter(
      (slug) => slugs.includes(slug),
    );
  for (const links of iteration.links ?? []) {
    const has = now.links[links.page];
    const lost = has && names(links).filter((slug) => !has.includes(slug));
    if (lost && lost.length > 0) {
      differences.push(
        `The page "${links.page}" lost its link to ${lost.join(", ")}`,
      );
    }
  }
  return differences;
}

function notReady(state: State, problem: string): readonly string[] {
  const chain = state.chains.find((c) => c.problem.slug === problem);
  if (!chain) return [`The chain "${problem}" is not there`];
  return missingIn(chain).map(
    (text) => `The chain "${problem}" is not ready: ${text}`,
  );
}

/** What is different after the chain went into an iteration and came back. */
const changedSince = (before: State, after: State): readonly string[] =>
  (["pages", "links", "measures", "grillings", "drifted"] as const).flatMap(
    (part) =>
      isEqual(before[part], after[part])
        ? []
        : [`After the second time, the ${part} are different`],
  );

export async function tryArchive({
  workspaceDir,
  initiative,
  folder = tmpdir(),
  disk = DISK,
  open = (dir) =>
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES, undefined, disk),
}: {
  readonly workspaceDir: string;
  /** Its id or local name. Without it, the open one. */
  readonly initiative?: string;
  /** The copy is in a new folder in this one, and is deleted at the end. */
  readonly folder?: string;
  readonly disk?: Disk;
  /** What saves the copy. A test passes one that loses something. */
  readonly open?: (dir: string) => FilesystemRepository;
}): Promise<ArchiveTrial> {
  const dir = join(folder, `atelier-archive-${crypto.randomUUID()}`);
  try {
    await copyWorkspace(workspaceDir, dir, disk);
    const useCases = createUseCases(open(dir), new InMemoryEventBus(), {
      ...{ origin: "cli", playbooks: EMBEDDED_PLAYBOOK_BUNDLES },
    });
    const run = () => tryOn(useCases);
    return await (initiative === undefined
      ? run()
      : useCases.contentChanges.inInitiative(initiative, run));
  } finally {
    await disk.removeTree(dir);
  }
}

async function tryOn(useCases: UseCases): Promise<ArchiveTrial> {
  const { iterations } = await useCases.readSnapshot.getSnapshot();
  const found = [...iterations]
    .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
    .flatMap((iteration) =>
      (artifactsOf(iteration).chains ?? [])
        .filter((chain) => hadEverything(iteration, chain))
        .map((chain) => ({ iteration, chain })),
    )[0];
  if (!found) {
    throw new Error(
      "No iteration has a chain with a discussion, a decision, finished steps, and what else it needs, so there is nothing to try.",
    );
  }
  const { iteration, chain } = found;
  const { problem, pages } = chain;
  const bringBack = async () => {
    await useCases.unarchive.unarchive({ pages: [problem], basis });
    return stateOf(useCases, pages);
  };

  const first = await bringBack();
  const missing = notReady(first, problem);
  await useCases.archive.archive({
    pages: [problem],
    ...(missing.length > 0 ? { reasons: { [problem]: "A trial" }, basis } : {}),
  });
  const second = await bringBack();
  return {
    ...{ chain: problem, iteration: iteration.number },
    differences: [
      ...lostFrom(iteration, pages, first),
      ...missing,
      ...changedSince(first, second),
      ...(missing.length > 0 ? [] : notReady(second, problem)),
    ],
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      workspace: { type: "string", default: ".atelier" },
      initiative: { type: "string" },
    },
  });
  const { chain, iteration, differences } = await tryArchive({
    workspaceDir: resolve(values.workspace),
    ...(values.initiative ? { initiative: values.initiative } : {}),
  });
  console.log(`The chain "${chain}" of iteration #${iteration}`);
  for (const difference of differences) console.log(`- ${difference}`);
  console.log(`Differences: ${differences.length}`);
  if (differences.length > 0) process.exitCode = 1;
}

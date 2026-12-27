import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import {
  areaOf,
  OLD_NAMES,
  oldNamesIn,
  type Place,
} from "./testing/old-names.ts";

/**
 * How many old names are left, for each area, new word, and file. It may only go down. After you
 * removed some, run `LOWER_NAMES=1 bun test src/names.test.ts`.
 */
type Left = Record<string, Record<string, Record<string, number>>>;

const ROOT = join(import.meta.dir, "..");
const LEFT = join(import.meta.dir, "testing", "old-names-left.json");
const READ = /\.(tsx?|md|ya?ml|json|html|css)$/;
/** The workspace, instructions from others, and the list itself. */
const SKIPPED =
  /^(\.atelier|\.agents)\/|^src\/(names\.test\.ts|testing\/old-names)|(^|\/)THIRD_PARTY/;

async function findOldNames(): Promise<Place[]> {
  const files = await $`git ls-files --cached --others --exclude-standard`
    .cwd(ROOT)
    .text();
  const places = await Promise.all(
    files
      .split("\n")
      .filter((f) => READ.test(f) && !SKIPPED.test(f))
      .map(async (file) => {
        const content = Bun.file(join(ROOT, file));
        // Git still lists a file that you deleted.
        if (!(await content.exists())) return [];
        return oldNamesIn(file, await content.text());
      }),
  );
  return places.flat();
}

function count(places: readonly Place[]): Left {
  const left: Left = {};
  for (const { file, use } of places) {
    left[areaOf(file)] ??= {};
    const area = left[areaOf(file)] ?? {};
    area[use] ??= {};
    const files = area[use] ?? {};
    files[file] = (files[file] ?? 0) + 1;
  }
  return left;
}

const total = (files: Record<string, number> = {}) =>
  Object.values(files).reduce((sum, n) => sum + n, 0);

const sorted = <T>(of: Record<string, T>): [string, T][] =>
  Object.entries(of).sort(([a], [b]) => (a < b ? -1 : 1));

/** Says what is wrong for each word and file whose number changed. */
function compare(places: readonly Place[], known: Left): string[] {
  const now = count(places);
  const problems: string[] = [];
  const keys = new Set(
    [now, known].flatMap((left) =>
      Object.entries(left).flatMap(([area, words]) =>
        Object.entries(words).flatMap(([use, files]) =>
          Object.keys(files).map((file) => JSON.stringify([area, use, file])),
        ),
      ),
    ),
  );
  for (const key of [...keys].sort()) {
    const [area, use, file] = JSON.parse(key) as [string, string, string];
    const found = now[area]?.[use]?.[file] ?? 0;
    const allowed = known[area]?.[use]?.[file] ?? 0;
    if (found > allowed) {
      const where = places
        .filter((p) => p.file === file && p.use === use)
        .map((p) => `    ${p.line ? `line ${p.line}` : "its name"}: ${p.old}`);
      problems.push(
        `${file} has ${found} old names, and ${allowed} are known. Use ${use}.`,
        ...where,
      );
    } else if (found < allowed) {
      problems.push(
        `${file} has only ${found} of ${allowed} old names for: ${use}. Run LOWER_NAMES=1 bun test src/names.test.ts`,
      );
    }
  }
  return problems;
}

test("no new use of an old name", async () => {
  const places = await findOldNames();
  const known: Left = await Bun.file(LEFT).json();
  if (process.env.LOWER_NAMES) {
    const now = count(places);
    for (const [area, words] of Object.entries(now)) {
      for (const [use, files] of Object.entries(words)) {
        // A file can have a new name, so only the area counts.
        const before = total(known[area]?.[use]);
        if (total(files) > before) {
          throw new Error(
            `${area} has ${total(files)} old names instead of ${before}. Use ${use}.\n${compare(places, known).join("\n")}`,
          );
        }
      }
    }
    const tidy = Object.fromEntries(
      sorted(now).map(([area, words]) => [
        area,
        Object.fromEntries(
          sorted(words).map(([use, files]) => [
            use,
            Object.fromEntries(sorted(files)),
          ]),
        ),
      ]),
    );
    await Bun.write(LEFT, `${JSON.stringify(tidy, null, 2)}\n`);
    return;
  }
  expect(compare(places, known).join("\n")).toBe("");
});

describe("the list of old names", () => {
  const found = (text: string, file = "src/model/example.ts") =>
    oldNamesIn(file, text).map((p) => p.use.split(" ")[0]?.replace(",", ""));

  test("a new use fails, and the message names the right word", () => {
    const places = oldNamesIn("src/model/new.ts", "let unalignedPages = 1;");
    expect(compare(places, {})).toEqual([
      "src/model/new.ts has 1 old names, and 0 are known. Use drifted, or up to date.",
      "    line 1: unaligned",
    ]);
  });

  test("names of files count too", () => {
    expect(oldNamesIn("src/DocumentCard.tsx", "")).toMatchObject([
      { line: 0, use: "page" },
    ]);
  });

  // Each row of the table on the page One language everywhere, and what decisions replaced.
  test.each([
    ["PageDocument", "page"],
    ["docType", "page"],
    ["DocumentTemplate", "page"],
    ["New Document", "page"],
    ["WorkspaceConfig", "initiative"],
    ["WorkspaceSnapshot", "initiative"],
    ["workspace.json", "initiative"],
    ['"/api/config"', "initiative"],
    ["activeInitiativeId", "open"],
    ["iterationStates", "page"],
    ["staleReasons", "drifted"],
    ["freshCount", "drifted"],
    ["not aligned", "drifted"],
    ["needs sync", "drifted"],
    ["Upstream changed", "drifted"],
    ["an unaligned page", "drifted"],
    ["an outdated page", "drifted"],
    ["Align now", "reconcile"],
    ["Mark synced", "reconcile"],
    ["one request for an agent", "signal"],
    ["SignalItem", "task"],
    ["acknowledged signal", "ready"],
    ["pendingSignal", "ready"],
    ["Queue for Batch", "queue"],
    ["flushComments", "queue"],
    ["leaseMs", "claim"],
    ["acknowledgeSignal", "claim"],
    ["medianPickupMs", "claim"],
    ["conversationText", "thread"],
    ["ArchivedIteration", "iteration"],
    ["Iterations / History", "iteration"],
    ["atelier archive close", "iteration"],
    ["HypothesisMeasure", "measure"],
    ["ImpactMeasure", "measure"],
    ["metric", "measure"],
    ["ImpactReport", "Atelier"],
    ["overallVerdict", "Atelier"],
    ["WorkflowTelemetry", "Atelier"],
    ["Living Decisions", "decision"],
    ["superseded", "replaced"],
    ["Discovery Sources", "source"],
    ["Living Glossary", "glossary"],
    ['reversalCost: "hard"', "one-way"],
    ["BUILTIN_PLAYBOOK", "embedded"],
    ["the built-in playbook", "embedded"],
    ["DEFAULT_PLAYBOOK_ID", "embedded"],
    ["hyperagentic-software", "hyperagentic"],
    ["PhaseCompletionCriterion", "completion"],
    ["frontPage", "cover"],
    ["runMigrations", "upgrade"],
    ["migrate", "upgrade"],
    ["Absorb & Remove", "archive"],
    ["the capability of a step", "role"],
    ["implement-hard", "role"],
    ["scout", "researcher"],
    ["atelier list-pages", "the"],
    ["--lease 30", "the"],
    ['action: "update-downstream"', "the"],
    ['"/api/ext/custom/x"', "a"],
    ["[[block:phase-questions]]", "a"],
  ])("%s", (old, use) => {
    expect(found(old)).toContain(use);
  });

  test.each([
    "document.querySelector('a')",
    "a page is aligned, open, or settled",
    'className="items-center align-middle"',
    "existsSync(path)",
    "useSyncExternalStore(a, b)",
    "a fresh agent looks with fresh eyes",
    "window.history.pushState()",
    "await requestJson(url)",
    "a decision that is hard to reverse",
    "/api/initiatives/api/pages",
    "[[hyperagentic:block:phase-questions]]",
    "the docs folder",
  ])("%s may stay", (text) => {
    expect(found(text)).toEqual([]);
  });
});

interface Term {
  readonly term: string;
  readonly definition: string;
  readonly aliases?: readonly string[];
  readonly invariants?: readonly string[];
}

test("the glossary and the list of old names do not contradict each other", async () => {
  const initiatives = join(ROOT, ".atelier", "initiatives");
  const terms: Term[] = [];
  for (const id of await readdir(initiatives)) {
    const dir = join(initiatives, id, "records", "glossary");
    for (const file of await readdir(dir).catch(() => [])) {
      terms.push((await Bun.file(join(dir, file)).json()).data);
    }
  }
  const names = new Set(terms.map((t) => t.term));
  expect(OLD_NAMES.filter((o) => o.term && !names.has(o.term))).toEqual([]);

  const wrong = terms
    // The step for the upgrade gate replaces it.
    .filter((t) => t.term !== "Migration policy")
    .flatMap((t) =>
      [t.term, t.definition, ...(t.aliases ?? []), ...(t.invariants ?? [])]
        .flatMap((text) => oldNamesIn("glossary", text))
        .map((p) => `${t.term}: ${p.old}, instead of ${p.use}`),
    );
  expect(wrong).toEqual([]);
});

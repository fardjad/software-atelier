import { describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { $ } from "bun";
import { OLD_NAMES, oldNamesIn, type Place } from "./support/old-names.ts";

const ROOT = join(import.meta.dir, "..");
const READ = /\.(tsx?|md|ya?ml|json|html|css)$/;
/** The workspace, instructions from others, and the list itself. */
const SKIPPED =
  /^(\.atelier|\.agents)\/|^test\/(names\.test\.ts|support\/old-names)|(^|\/)THIRD_PARTY/;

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

/** What to write instead of each old name. */
const problemsOf = (places: readonly Place[]): string[] =>
  places.map(
    ({ file, line, old, use }) =>
      `${file}, ${line ? `line ${line}` : "its name"}: "${old}". Use ${use}.`,
  );

// If a word means something else in a place, add the place to `keep` in `old-names.ts`.
test("no old name is used", async () => {
  expect(problemsOf(await findOldNames())).toEqual([]);
});

describe("the list of old names", () => {
  const found = (text: string, file = "src/model/example.ts") =>
    oldNamesIn(file, text).map((p) => p.use.split(" ")[0]?.replace(",", ""));

  test("a new use is found, and the message names the right word", () => {
    const places = oldNamesIn("src/model/new.ts", "let unalignedPages = 1;");
    expect(problemsOf(places)).toEqual([
      'src/model/new.ts, line 1: "unaligned". Use drifted, or up to date.',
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

  const wrong = terms.flatMap((t) =>
    [t.term, t.definition, ...(t.aliases ?? []), ...(t.invariants ?? [])]
      .flatMap((text) => oldNamesIn("glossary", text))
      .map((p) => `${t.term}: ${p.old}, instead of ${p.use}`),
  );
  expect(wrong).toEqual([]);
});

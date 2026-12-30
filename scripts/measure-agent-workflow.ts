/**
 * Measures how many CLI calls an agent needs, how much output it has to read, and whether the
 * final status is correct. Runs in a temporary workspace.
 *
 *   bun scripts/measure-agent-workflow.ts [--out <file.json>]
 *
 * The calls follow the instructions in SKILL.md. They are part of the result, so a comparison
 * between two versions can be checked.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  createUseCases,
  type UseCases,
} from "../src/infrastructure/shared/atelier.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { closeWebApps, webAppFor } from "../test/support/web-app.ts";

const ROOT = join(import.meta.dir, "..");
const PAGES = ["login", "sessions", "tokens"] as const;

interface Call {
  readonly command: string;
  readonly outputBytes: number;
}

interface ScenarioResult {
  readonly scenario: string;
  readonly calls: number;
  readonly outputBytes: number;
  readonly correctStatus: string;
  readonly commands: readonly Call[];
}

class Agent {
  readonly calls: Call[] = [];
  constructor(readonly workspace: string) {}

  /** Runs one CLI command the way an agent does and records what it has to read. */
  async run(...args: readonly string[]): Promise<string> {
    const proc = Bun.spawn(
      ["bun", join(ROOT, "src/bin.ts"), ...args, "--workspace", this.workspace],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    if (code !== 0) throw new Error(`${args.join(" ")} failed: ${err || out}`);
    this.calls.push({
      command: args
        .map((a) => (a.length > 60 ? `${a.slice(0, 57)}...` : a))
        .join(" "),
      outputBytes: Buffer.byteLength(out),
    });
    return out;
  }

  result(scenario: string, correctStatus: string): ScenarioResult {
    return {
      scenario,
      calls: this.calls.length,
      outputBytes: this.calls.reduce((sum, c) => sum + c.outputBytes, 0),
      correctStatus,
      commands: this.calls,
    };
  }
}

function openUseCases(workspace: string): UseCases {
  return createUseCases(
    new FilesystemRepository(workspace, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { playbooks: EMBEDDED_PLAYBOOK_BUNDLES },
  );
}

/** A value from the text that a command prints, such as the revision. */
function fieldOf(text: string, name: string): string {
  const value = new RegExp(`^${name}: (.+)$`, "m").exec(text)?.[1];
  if (!value) throw new Error(`There is no "${name}" in: ${text}`);
  return value;
}

const USE_TEN = { find: "15 minutes", replace: "10 minutes" };

const DECISION = {
  title: "Credential expiry",
  verdict: "Credentials expire after 15 minutes.",
  status: "accepted",
  approval: { kind: "quote", quote: "Yes, 15 minutes" },
};

async function seedPages(useCases: UseCases): Promise<void> {
  await useCases.saveRecord.upsertRecord("decisions", DECISION, "dec-expiry");
  for (const slug of PAGES) {
    await useCases.savePage.upsertPage({
      slug,
      phase: "discuss",
      pageType: "decision-log",
      title: `About ${slug}`,
      summary: `How ${slug} work.`,
      body: `## Expiry\n\nThe ${slug} rule: credentials expire after 15 minutes.\n\n## Background\n\n${"Some background about this topic. ".repeat(20)}`,
      dependsOn: ["dec-expiry"],
    });
  }
}

/** Four comments in one request. The last one cannot be done. */
async function measureComments(workspace: string): Promise<ScenarioResult> {
  const useCases = openUseCases(workspace);
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  await seedPages(useCases);
  const targets = [...PAGES, "login"];
  const ids: string[] = [];
  for (const slug of targets) {
    const comment = await useCases.comments.addComment({
      phase: "discuss",
      target: { kind: "page", id: slug, label: slug },
      body: slug === "login" && ids.length === 3 ? "Attach the log" : "Use 10",
    });
    ids.push(comment.id);
  }
  await useCases.comments.sendQueuedComments();

  const agent = new Agent(workspace);
  const signal = JSON.parse(
    await agent.run(
      "listen",
      "--agent",
      "tester",
      "--initiative",
      (await useCases.manageInitiatives.getInitiative()).id,
      "--once",
    ),
  ) as {
    readonly id: string;
    readonly claimId: string;
    readonly tasks: readonly {
      readonly id: string;
      readonly message: string;
    }[];
  };
  const pages = [];
  for (const slug of PAGES) {
    const page = await agent.run("page", "get", slug, "--no-guidance");
    const revision = fieldOf(page, "revision");
    pages.push({ slug, revision, patches: [USE_TEN] });
  }
  await agent.run(
    "operation",
    "run",
    "apply-change-set",
    "--json",
    JSON.stringify({ pages }),
  );
  // Comments from the same millisecond have no fixed order, so look at the text.
  const tasksFor = (message: string) =>
    signal.tasks.filter((t) => t.message === message).map((t) => t.id);
  const claim = ["--claim", signal.claimId];
  await agent.run(
    "finish",
    ...tasksFor("Use 10"),
    ...claim,
    "--as",
    "done",
    "--summary",
    "Changed 15 minutes to 10 minutes.",
  );
  await agent.run(
    "finish",
    ...tasksFor("Attach the log"),
    ...claim,
    "--as",
    "failed",
    "--summary",
    "The log could not be attached because it does not exist.",
  );

  const { comments } = await openUseCases(workspace).readSnapshot.getSnapshot();
  const expected = ["resolved", "resolved", "resolved", "sent"];
  const correct = ids.filter(
    (id, i) => comments.find((c) => c.id === id)?.status === expected[i],
  ).length;
  return agent.result(
    "Four comments, one cannot be done",
    `${correct} of ${ids.length}`,
  );
}

/** One approved decision that changes three pages. */
async function measureDecision(workspace: string): Promise<ScenarioResult> {
  const useCases = openUseCases(workspace);
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  await seedPages(useCases);
  await useCases.reconcile.markArtifactsReconciled();
  await useCases.saveRecord.upsertRecord(
    "decisions",
    {
      ...DECISION,
      verdict: "Credentials expire after 10 minutes.",
      approval: { kind: "quote", quote: "Make it 10 minutes" },
    },
    "dec-expiry",
  );

  const agent = new Agent(workspace);
  const decision = await agent.run(
    "artifact",
    "get",
    "record:decisions:dec-expiry",
  );
  const pages = [];
  for (const id of fieldOf(decision, "used by").split(", ")) {
    const slug = id.slice("page:".length);
    const page = await agent.run("page", "get", slug, "--no-guidance");
    const revision = fieldOf(page, "revision");
    pages.push({ slug, revision, patches: [USE_TEN] });
  }
  await agent.run(
    "hyperagentic",
    "incorporate-decision",
    "--json",
    JSON.stringify({
      decision: "dec-expiry",
      revision: fieldOf(decision, "revision"),
      pages,
    }),
  );

  const snap = await openUseCases(workspace).readSnapshot.getSnapshot();
  const correct = PAGES.filter(
    (slug) =>
      snap.pages.find((p) => p.slug === slug)?.body.includes("10 minutes") &&
      !snap.drift.nodes.find((n) => n.id === `page:${slug}`)?.drifted,
  ).length;
  return agent.result(
    "One decision that affects three pages",
    `${correct} of ${PAGES.length}`,
  );
}

const results: ScenarioResult[] = [];
for (const measure of [measureComments, measureDecision]) {
  const workspace = await mkdtemp(join(tmpdir(), "atelier-measure-"));
  try {
    await webAppFor(workspace);
    results.push(await measure(workspace));
  } finally {
    await closeWebApps();
    await rm(workspace, { recursive: true, force: true });
  }
}

const outFlag = process.argv.indexOf("--out");
const out = outFlag > 0 ? process.argv[outFlag + 1] : undefined;
if (out) await Bun.write(out, `${JSON.stringify(results, null, 2)}\n`);
console.table(
  results.map(({ scenario, calls, outputBytes, correctStatus }) => ({
    scenario,
    calls,
    outputBytes,
    correctStatus,
  })),
);

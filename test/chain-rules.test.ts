/** Agents only set the links of a chain if what they read says so. */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { CHAIN_RULES } from "../src/playbooks/hyperagentic/chain-rules.ts";
import { gapTask } from "../src/playbooks/hyperagentic/chain-tasks.ts";
import { chainsOf } from "../src/playbooks/hyperagentic/chains.ts";
import { HYPERAGENTIC_PLAYBOOK } from "../src/playbooks/hyperagentic/playbook.ts";
import { HYPERAGENTIC_ROLES } from "../src/playbooks/hyperagentic/roles.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

const PROBLEM = "01-problem-brief";
const ALL_PHASES = ["discover", "discuss", "model", "plan"];

async function setup(enabledPhases: readonly string[] = ALL_PHASES) {
  const dir = await mkdtemp(join(tmpdir(), "atelier-rules-"));
  dirs.push(dir);
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { origin: "cli" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  await useCases.manageInitiatives.updateInitiative({ enabledPhases });
  await useCases.savePage.scaffoldMissingTemplates();
  const write = async (slug: string, more: object = {}) => {
    const { pages } = await useCases.readSnapshot.getSnapshot();
    const page = pages.find((p) => p.slug === slug);
    await useCases.savePage.upsertPage({
      ...{ slug, phase: "model", pageType: "note", title: slug, summary: "" },
      ...page,
      body: `About ${slug}`,
      ...more,
    });
  };
  /** The first gap, and what the task for it says. */
  const next = async () => {
    const { pages, ...snap } = await useCases.readSnapshot.getSnapshot();
    const chains = chainsOf({ ...snap, pages });
    const [chain] = chains;
    if (!chain) throw new Error("No chain");
    return {
      gap: chain.gap?.kind ?? null,
      about: chain.gap?.about,
      message: gapTask(chain, chains, pages)?.message ?? "",
    };
  };
  return { useCases, write, next };
}

test("a new initiative first lacks the problem, and then its discussion", async () => {
  const { write, next } = await setup();
  expect(await next()).toMatchObject({ gap: "not-described" });
  await write(PROBLEM);
  expect(await next()).toMatchObject({
    gap: "no-discussion",
    about: "02-solution-and-measures",
  });
});

test("a phase that is turned on later has the same link", async () => {
  const { useCases } = await setup(["discover", "plan"]);
  await useCases.savePage.scaffoldMissingTemplates("discuss");
  const page = await useCases.readContent.getPage("02-solution-and-measures");
  expect(page?.dependsOn).toEqual([PROBLEM]);
  // Without the problem, there is nothing to link to.
  await useCases.savePage.deletePage("02-solution-and-measures");
  await useCases.savePage.deletePage(PROBLEM);
  await useCases.savePage.scaffoldMissingTemplates("discuss");
  const again = await useCases.readContent.getPage("02-solution-and-measures");
  expect(again?.dependsOn ?? []).toEqual([]);
});

test("who follows the tasks from a problem to a step closes each gap", async () => {
  const { useCases, write, next } = await setup();
  await write(PROBLEM);
  const seen: (string | null)[] = [];
  /** Checks that the task names what somebody has to set, and that this closes the gap. */
  const follow = async (named: readonly string[], act: () => Promise<void>) => {
    const { gap, message } = await next();
    seen.push(gap);
    for (const text of named) expect(message).toContain(text);
    await act();
    await useCases.reconcile.markArtifactsReconciled();
    expect((await next()).gap).not.toBe(gap);
  };
  const chain = `chain-${PROBLEM}`;
  await follow(["`dependsOn`", PROBLEM, chain, "needsModel"], async () => {
    await write("02-solution-and-measures");
    await useCases.saveRecord.upsertRecord(
      "chains",
      { problem: PROBLEM, needsModel: true },
      chain,
    );
  });
  await follow([`problems: ["${PROBLEM}"]`, "approval"], async () => {
    await useCases.saveRecord.upsertRecord(
      "decisions",
      {
        ...{ title: "Do it", verdict: "Yes", status: "accepted" },
        problems: [PROBLEM],
        approval: { kind: "quote", quote: "Yes" },
      },
      "do-it",
    );
  });
  await follow(["`dependsOn`", "02-solution-and-measures"], () =>
    write("terms", { dependsOn: ["02-solution-and-measures"] }),
  );
  await follow([`carriesOut: ["${PROBLEM}"]`], async () => {
    await useCases.saveRecord.upsertRecord("plan", {
      title: "P",
      steps: [{ id: "a", title: "Build it", carriesOut: [PROBLEM] }],
    });
  });
  expect(seen).toEqual(["no-discussion", "no-decision", "no-model", "no-step"]);
  expect((await next()).gap).toBe("step-not-done");

  // An agent with the step does not have to look for the problem.
  await useCases.sendSignal.send({
    tasks: [
      {
        ...{ action: "execute-plan", phase: "plan", message: "Do it" },
        origin: { kind: "plan-step", id: "a" },
      },
    ],
  });
  const context = (await useCases.claimTasks.claimNext())?.tasks[0]?.context;
  expect(context).toContain(`The problem behind this step:\n- "`);
  expect(context).toContain(`(page:${PROBLEM})`);
  expect(context).toContain('- "Do it" (record:decisions:do-it)');
  expect(context).toContain("(page:02-solution-and-measures)");
});

test("the agents that write pages, records, and plans know all rules", () => {
  const instructions = [
    HYPERAGENTIC_PLAYBOOK.skillFragment,
    ...(HYPERAGENTIC_ROLES.roles ?? [])
      .filter((r) => ["architect", "editor"].includes(r.id))
      .map((r) => r.systemInstructions),
  ];
  expect(instructions).toHaveLength(3);
  for (const text of instructions) {
    for (const rule of CHAIN_RULES) expect(text).toContain(rule);
  }
});

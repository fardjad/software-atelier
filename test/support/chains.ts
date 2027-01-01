/** Two problems with their chains, in a workspace in memory, for tests about archiving. */
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { type Iteration, listIterationPages } from "../../src/model/index.ts";
import {
  chainPages,
  chainsOf,
} from "../../src/playbooks/hyperagentic/model/chains/index.ts";
import type { ExecutablePlan } from "../../src/playbooks/hyperagentic/model/plans/index.ts";
import { createTestUseCases } from "./atelier.ts";
import { newWorkspace, repositoryOf } from "./workspace.ts";

export const step = (
  id: string,
  carriesOut: readonly string[],
  more: object = {},
) => ({
  ...{ id, title: `Step ${id}`, status: "done", carriesOut },
  ...more,
});
export const open = { status: "pending" };
/** A goal that is a text, and a result that meets it. */
export const measuredOnce = (value: string) => {
  const goal = { kind: "text", text: "It feels fast" };
  return { goal, results: [{ goal, value, met: true, at: "now" }] };
};

/** The problems `a` and `b`, each with a discussion, and a page for the plan. */
export async function setup() {
  const repository = repositoryOf(newWorkspace());
  const useCases = createTestUseCases(repository, new InMemoryEventBus(), {
    origin: "cli",
  });
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const page of (await useCases.readSnapshot.getSnapshot()).pages) {
    await useCases.deletePages.deletePages({ pages: [page.slug] });
  }
  const page = (
    slug: string,
    phase: string,
    pageType: string,
    dependsOn: readonly string[] = [],
    more: object = {},
  ) =>
    useCases.savePage.upsertPage({
      ...{ slug, phase, pageType, dependsOn },
      ...{ title: `Page ${slug}`, summary: "", body: `About ${slug}` },
      ...more,
    });
  const problem = async (slug: string) => {
    await page(slug, "discover", "problem-brief");
    await useCases.saveRecord.upsertRecord(
      "chains",
      { problem: slug, needsModel: false, needsImpact: false },
      `chain-${slug}`,
    );
  };
  const decide = (id: string, problems: readonly string[], more: object = {}) =>
    useCases.saveRecord.upsertRecord(
      "decisions",
      {
        ...{ title: `Decision ${id}`, verdict: `Verdict ${id}`, problems },
        ...{ status: "accepted", approval: { kind: "quote", quote: "Yes" } },
        ...more,
      },
      id,
    );
  const plan = (steps: readonly object[], more: object = {}) =>
    useCases.saveRecord.upsertRecord("plan", { title: "P", steps, ...more });
  const savedPlan = async () =>
    (await useCases.readContent.getRecord("plan", "default"))
      ?.data as unknown as ExecutablePlan;
  const chain = async (slug: string) => {
    const found = chainsOf(await useCases.readSnapshot.getSnapshot()).find(
      (c) => c.problem.slug === slug,
    );
    if (!found) throw new Error(`No chain for ${slug}`);
    return {
      pages: chainPages(found).map((p) => p.slug),
      steps: found.steps.map((s) => s.id),
      decisions: found.decisions.map((d) => d.id),
      gap: found.gap?.kind ?? null,
    };
  };
  const slugs = async () =>
    (await useCases.readSnapshot.getSnapshot()).pages.map((p) => p.slug).sort();
  const drifted = async () =>
    (await useCases.readSnapshot.getSnapshot()).drift.nodes
      .filter((n) => n.drifted)
      .map((n) => n.id)
      .sort();
  const states = async () =>
    (await useCases.readSnapshot.getSnapshot()).pageStates;
  const settle = () => useCases.reconcile.markArtifactsReconciled();

  for (const slug of ["a", "b"]) {
    await problem(slug);
    await page(`about-${slug}`, "discuss", "note", [slug]);
    await decide(`d-${slug}`, [slug]);
  }
  await page("the-plan", "plan", "executable-plan");
  await settle();
  return {
    ...{ useCases, repository, page, problem, decide, plan, savedPlan },
    ...{ chain, slugs, drifted, states, settle },
  };
}

/** The same with one discussion for both problems, which also shows a diagram and a question. */
export async function shared() {
  const all = await setup();
  const { useCases, page, settle } = all;
  await useCases.deletePages.deletePages({ pages: ["about-a"] });
  await useCases.deletePages.deletePages({ pages: ["about-b"] });
  await useCases.saveRecord.upsertRecord(
    "diagrams",
    { title: "Old", kind: "mermaid", mermaidSource: "graph TD; A-->B" },
    "drawing",
  );
  await useCases.saveRecord.upsertRecord(
    "diagrams",
    { title: "In an option", kind: "mermaid", mermaidSource: "graph TD; C" },
    "option",
  );
  await useCases.saveRecord.upsertRecord(
    "questions",
    {
      title: "Which one?",
      status: "answered",
      options: [{ id: "x", label: "X", diagramId: "option" }],
      answer: {
        ...{ selectedOptionIds: ["x"], freeText: "" },
        answeredAt: "2026-01-01T00:00:00.000Z",
      },
    },
    "which",
  );
  const body =
    "First text\n\n[[hyperagentic:diagram:drawing]]\n\n[[hyperagentic:question:which]]\n";
  await page("both", "discuss", "note", ["a", "b"], { body });
  await settle();
  return all;
}

/** The slugs of the pages of an iteration, with a mark for copies. */
export const shape = (iteration: Iteration | undefined) =>
  iteration
    ? listIterationPages(iteration)
        .map((p) => (p.copy ? `${p.slug} (copy)` : p.slug))
        .sort()
    : [];

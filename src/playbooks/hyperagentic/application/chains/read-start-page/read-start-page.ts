import {
  type Iteration,
  type Page,
  type PlaybookPhase,
  placeholdersIn,
  recordAnchor,
} from "../../../../../model/index.ts";
import { restingIn } from "../../../model/chains/index.ts";
import {
  checkNeededFor,
  type Decision,
  type Question,
} from "../../../model/decisions/index.ts";
import type { ExecutablePlan } from "../../../model/plans/index.ts";
import type { StartPageData } from "./ports/snapshot.ts";

/** Something that only the user can do. */
export interface WaitingItem {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  /** Where to do it, inside the initiative. */
  readonly path: string;
}

function recordsOf<T>(snapshot: StartPageData, collection: string): T[] {
  return (snapshot.records[collection] ?? []).map((r) => r.data as T);
}

function planOf(snapshot: StartPageData): ExecutablePlan | undefined {
  return recordsOf<ExecutablePlan>(snapshot, "plan")[0];
}

const showsQuestion = (page: Page, id: string): boolean =>
  placeholdersIn(page.body).some((h) => h.kind === "question" && h.id === id);

/** Where to answer a question: on the page that shows it, or else in the list of all questions. */
export function questionPath(id: string, pages: readonly Page[]): string {
  const page = pages.find((p) => showsQuestion(p, id));
  return `${page ? `/pages/${page.slug}` : "/views/questions"}#${recordAnchor(id)}`;
}

export function whatWaits(snapshot: StartPageData): readonly WaitingItem[] {
  const decisions = recordsOf<Decision>(snapshot, "decisions");
  const resting = restingIn(snapshot);
  const toCheck = decisions.filter((d) =>
    ["reported", "missing"].includes(checkNeededFor(d) ?? ""),
  ).length;
  /** The page that shows a question, in the order of the pages. */
  const pages = pagesByPhase(snapshot).flatMap((g) => g.pages);
  const placeOf = (id: string) => pages.findIndex((p) => showsQuestion(p, id));
  const planPage = snapshot.pages.find((p) => p.pageType === "executable-plan");
  return [
    ...recordsOf<Question>(snapshot, "questions")
      .filter((q) => q.status === "open" && !resting.questions.has(q.id))
      .map((q) => ({ q, place: placeOf(q.id) }))
      .sort((a, b) => a.place - b.place)
      .map(({ q }) => ({
        id: `question:${q.id}`,
        kind: "Question",
        title: q.title,
        path: questionPath(q.id, pages),
      })),
    ...(planOf(snapshot)?.steps ?? [])
      .filter((s) => s.status === "blocked")
      .map((s) => ({
        id: `step:${s.id}`,
        kind: "Failed step",
        title: s.title,
        path: planPage ? `/pages/${planPage.slug}` : "/phases/plan",
      })),
    ...decisions
      .filter((d) => d.status === "proposed" && !resting.decisions.has(d.id))
      .map((d) => ({
        id: `decision:${d.id}`,
        kind: "Decision to accept",
        title: d.title,
        path: `/views/decisions#${recordAnchor(d.id)}`,
      })),
    ...(toCheck > 0
      ? [
          {
            id: "decisions-to-check",
            kind: "Decisions",
            title: `${toCheck} without an approval that you confirmed`,
            path: "/views/decisions",
          },
        ]
      : []),
  ];
}

/** Null if no plan has work left. */
export function planInProgress(snapshot: StartPageData): {
  readonly title: string;
  readonly done: number;
  readonly total: number;
} | null {
  const plan = planOf(snapshot);
  const steps = plan?.steps ?? [];
  const done = steps.filter((s) => s.status === "done").length;
  return plan && done < steps.length
    ? { title: plan.title, done, total: steps.length }
    : null;
}

/** The enabled phases in their order, each with its pages. */
export function pagesByPhase(snapshot: StartPageData): readonly {
  readonly phase: PlaybookPhase;
  readonly pages: readonly Page[];
}[] {
  return [...snapshot.playbook.phases]
    .sort((a, b) => a.order - b.order)
    .filter((p) => snapshot.initiative.enabledPhases.includes(p.id))
    .map((phase) => ({
      phase,
      pages: snapshot.pages
        .filter((p) => p.phase === phase.id)
        .sort((a, b) => a.order - b.order),
    }));
}

export function lastIteration(snapshot: StartPageData): Iteration | undefined {
  return [...snapshot.iterations].sort((a, b) => b.number - a.number)[0];
}

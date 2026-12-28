/**
 * Atelier finds what a round of a grilling changed, because an agent can forget to report it. It
 * keeps hashes of what was there when the round was sent, and compares them when it is saved.
 */
import { createHash } from "node:crypto";
import type { CollectionRecordsMap, Page } from "../../model/index.ts";
import { PLAN } from "./grilling-state.ts";
import {
  type ExecutablePlan,
  type Grilling,
  type GrillingItem,
  type GrillingRoundChanges,
  type GrillingState,
  type HashChange,
  WRITTEN_PLAN_FIELDS,
  WRITTEN_STEP_FIELDS,
} from "./schemas.ts";

interface Workspace {
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
}

/** The order of the keys does not count. */
const sorted = (_key: string, value: unknown): unknown =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
      )
    : value;

const hashOf = (value: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(value, sorted))
    .digest("hex")
    .slice(0, 12);

const textOf = (body: string): string => body.replace(/\r\n/g, "\n").trim();

/** Hashes the fields that somebody writes. An empty one is like a missing one. */
const hashFields = (
  data: object,
  written: Readonly<Record<string, boolean>>,
): string =>
  hashOf(
    Object.fromEntries(
      Object.entries(data).filter(
        ([key, value]) =>
          written[key] &&
          value !== "" &&
          !(Array.isArray(value) && value.length === 0),
      ),
    ),
  );

const stepItems = (
  steps: ExecutablePlan["steps"] = [],
): readonly GrillingItem[] =>
  steps.map((step) => ({
    id: step.id,
    hash: hashFields(step, WRITTEN_STEP_FIELDS),
    title: step.title,
  }));

/**
 * The parts of a text by their headings, at any level. The text before the first one has an empty
 * id. A heading that is there again gets its number after a line break.
 */
function sectionItems(body: string): readonly GrillingItem[] {
  let section = { heading: "", lines: [] as string[] };
  const sections = [section];
  let fence = "";
  for (const line of textOf(body).split("\n")) {
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark?.startsWith(fence) && line.trim() === mark) fence = "";
    const heading = fence ? undefined : line.match(/^#{1,6}\s+(.+?)\s*$/)?.[1];
    if (heading) {
      section = { heading, lines: [] };
      sections.push(section);
    }
    section.lines.push(line);
  }
  const seen = new Map<string, number>();
  return sections.flatMap(({ heading, lines }) => {
    const text = lines.join("\n").trim();
    if (!text) return [];
    const nth = (seen.get(heading) ?? 0) + 1;
    seen.set(heading, nth);
    return [
      { id: nth === 1 ? heading : `${heading}\n${nth}`, hash: hashOf(text) },
    ];
  });
}

const planOf = ({ records }: Workspace): Partial<ExecutablePlan> =>
  (records.plan?.find((r) => r.id === "default")?.data ??
    {}) as Partial<ExecutablePlan>;

function stateOf(grilling: Grilling, workspace: Workspace): GrillingState {
  const body =
    workspace.pages.find((p) => p.slug === grilling.page)?.body ?? "";
  if (!grilling.dependsOn.includes(PLAN)) return { items: sectionItems(body) };
  const plan = planOf(workspace);
  return {
    items: stepItems(plan.steps),
    plan: hashFields(plan, WRITTEN_PLAN_FIELDS),
    text: hashOf(textOf(body)),
  };
}

/** Keeps the state for the next round. A round that was sent before keeps its first one. */
export function startingRound(
  grilling: Grilling,
  workspace: Workspace,
): Grilling {
  const round = grilling.rounds.length + 1;
  if (grilling.start?.round === round) return grilling;
  return {
    ...grilling,
    start: { round, ...stateOf(grilling, workspace) },
  };
}

const differs = (
  before: string | undefined,
  after: string | undefined,
): HashChange | undefined =>
  before === after
    ? undefined
    : { ...(before ? { before } : {}), ...(after ? { after } : {}) };

/** What differs now from the start of the round. Undefined if nobody kept that state. */
export function roundChanges(
  grilling: Grilling,
  workspace: Workspace,
): GrillingRoundChanges | undefined {
  const { start } = grilling;
  if (start?.round !== grilling.rounds.length + 1) return undefined;
  const now = stateOf(grilling, workspace);
  const was = new Map(start.items.map((i) => [i.id, i]));
  const is = new Map(now.items.map((i) => [i.id, i]));
  if (now.plan) {
    // Archiving moves a step that is done out of the list, but does not remove it.
    for (const item of stepItems(planOf(workspace).archivedSteps)) {
      if (was.has(item.id) && !is.has(item.id)) is.set(item.id, item);
    }
  }
  const items = [...new Set([...was.keys(), ...is.keys()])].flatMap((id) => {
    const before = was.get(id);
    const change = differs(before?.hash, is.get(id)?.hash);
    if (!change) return [];
    const title = change.after ? undefined : before?.title;
    return [{ id, ...change, ...(title ? { title } : {}) }];
  });
  const [before, after] = [start.items, now.items].map((list) =>
    list.map((i) => i.id),
  ) as [string[], string[]];
  const reordered =
    now.plan !== undefined && JSON.stringify(before) !== JSON.stringify(after);
  const plan = differs(start.plan, now.plan);
  const text = differs(start.text, now.text);
  return {
    items,
    ...(reordered ? { order: { before, after } } : {}),
    ...(plan ? { plan } : {}),
    ...(text ? { text } : {}),
  };
}

import type { CollectionRecordsMap } from "../../../../model/index.ts";
import type { Question } from "../decisions/index.ts";
import type {
  Grilling,
  GrillingPart,
  GrillingRound,
  HashChange,
} from "./schemas.ts";

/** What the state of a grilling means. The browser and the operations both use this. */

export const DEFAULT_ROUNDS = 5;

/** A grilling that depends on this is about a plan. */

/** Not the slug alone, because a text that mentions the page would then link to the record. */
export const grillingIdOf = (page: string): string => `grill-${page}`;

export const grillingOf = (
  records: CollectionRecordsMap,
  page: string,
): Grilling | undefined =>
  records.grillings?.find((r) => r.id === grillingIdOf(page))
    ?.data as unknown as Grilling | undefined;

const withoutAnswer = (
  ids: readonly string[],
  records: CollectionRecordsMap,
): readonly string[] =>
  ids.filter((id) => {
    const question = records.questions?.find((r) => r.id === id)?.data as
      | Partial<Question>
      | undefined;
    return question?.status === "open";
  });

/** The questions of the last round that have no answer yet. */
export const openQuestions = (
  grilling: Grilling,
  records: CollectionRecordsMap,
): readonly string[] =>
  withoutAnswer(grilling.rounds.at(-1)?.questions ?? [], records);

/** The ids of all questions that this grilling or an earlier one of the page asked. */
export const askedIn = (grilling: Grilling): readonly string[] => [
  ...new Set([
    ...(grilling.earlierQuestions ?? []),
    ...grilling.rounds.flatMap((r) => r.questions),
  ]),
];

/** All questions without an answer that this grilling or an earlier one of the page asked. */
export const allOpenQuestions = (
  grilling: Grilling,
  records: CollectionRecordsMap,
): readonly string[] => withoutAnswer(askedIn(grilling), records);

/** Who does the next round. A fresh agent checks once the interview has nothing left to ask. */
export function nextPart({ rounds }: Grilling): GrillingPart {
  const last = rounds.at(-1);
  if (!last || last.questions.length > 0) return "interview";
  return last.by === "fresh" ? "interview" : "fresh";
}

const isSerious = ({ found, questions }: GrillingRound): boolean =>
  found.length + questions.length > 0;

/** Whether a fresh agent only found small points in this round. */
const hasOnlyMinor = (round: GrillingRound | undefined): boolean =>
  round?.by === "fresh" && !isSerious(round) && (round.minor?.length ?? 0) > 0;

/** What the next round is about. */
export function nextScope(
  grilling: Grilling,
): "page" | "minor-points" | "corrections" {
  const { rounds, maxRounds } = grilling;
  if (hasOnlyMinor(rounds.at(-1))) return "minor-points";
  return nextPart(grilling) === "fresh" &&
    rounds.length >= maxRounds &&
    correctedPoints(grilling).length > 0
    ? "corrections"
    : "page";
}

/** What the last interview corrected, and what the check before it found. */
export function correctedPoints({ rounds }: Grilling): readonly string[] {
  const last = rounds.at(-1);
  if (last?.by !== "interview") return [];
  const check = rounds.at(-2);
  return [...(check?.by === "fresh" ? [check] : []), last].flatMap((r) => [
    ...r.found,
    ...(r.minor ?? []),
  ]);
}

/** How a grilling ends after its last round. Null if there is another one. */
export function endOf({
  rounds,
  maxRounds,
  repeat,
}: Grilling): Pick<Grilling, "status" | "reason"> | null {
  const last = rounds.at(-1);
  if (!last) return null;
  const atLimit = rounds.length >= maxRounds;
  const limit = { status: "stopped", reason: "limit" } as const;
  if (last.by === "fresh") {
    if (isSerious(last)) return atLimit ? limit : null;
    return hasOnlyMinor(last) ? null : { status: "clear" };
  }
  if (!repeat) return { status: "stopped", reason: "one-round" };
  if (hasOnlyMinor(rounds.at(-2)) && !isSerious(last)) {
    return { status: "clear" };
  }
  if (!atLimit) return null;
  // The limit does not end a grilling on a correction. One last check follows, but only once.
  const hadLastCheck = rounds.slice(maxRounds).some((r) => r.by === "fresh");
  return hadLastCheck || last.questions.length > 0 ? limit : null;
}

/** How many points nobody settled yet. An interview corrects or asks, but a fresh agent only reports. */
export function openPoints(
  grilling: Grilling,
  records: CollectionRecordsMap,
): number {
  const last = grilling.rounds.at(-1);
  const reported =
    last?.by === "fresh" ? last.found.length + (last.minor?.length ?? 0) : 0;
  return openQuestions(grilling, records).length + reported;
}

/** The pages with a question of a grilling that has no answer. */
export const pagesWithOpenQuestions = (
  records: CollectionRecordsMap,
): readonly string[] =>
  (records.grillings ?? []).flatMap(({ data }) => {
    const grilling = data as unknown as Grilling;
    return allOpenQuestions(grilling, records).length > 0
      ? [grilling.page]
      : [];
  });

/** The element of a page that shows the points of the last round. */
export const pointsAnchor = (page: string): string => `grilling-points-${page}`;

export const count = (n: number, what: string): string =>
  `${n} ${what}${n === 1 ? "" : "s"}`;

export interface TextSection {
  /**
   * The heading, which is empty for the text before the first one. A heading that is there again
   * gets its number after a line break.
   */
  readonly id: string;
  /** The line of the text where the section starts. */
  readonly line: number;
  readonly text: string;
}

/** The parts of a text by their headings, at any level. */
export function sectionsOf(body: string): readonly TextSection[] {
  let section = { heading: "", line: 0, lines: [] as string[] };
  const sections = [section];
  let fence = "";
  for (const [at, line] of body.replace(/\r\n/g, "\n").split("\n").entries()) {
    const mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (mark && !fence) fence = mark;
    else if (mark?.startsWith(fence) && line.trim() === mark) fence = "";
    const heading = fence ? undefined : line.match(/^#{1,6}\s+(.+?)\s*$/)?.[1];
    if (heading) {
      section = { heading, line: at, lines: [] };
      sections.push(section);
    }
    section.lines.push(line);
  }
  const seen = new Map<string, number>();
  return sections.flatMap(({ heading, line, lines }) => {
    const text = lines.join("\n").trim();
    if (!text) return [];
    const nth = (seen.get(heading) ?? 0) + 1;
    seen.set(heading, nth);
    return [{ id: nth === 1 ? heading : `${heading}\n${nth}`, line, text }];
  });
}

/** What changed during the rounds of a grilling. What the user did between them does not count. */
export interface GrillingChanges {
  /** Ids of steps, or of sections for a page without a plan. */
  readonly changed: readonly string[];
  readonly added: readonly string[];
  readonly removed: readonly { readonly id: string; readonly title?: string }[];
  /** Steps whose order to another step changed. */
  readonly moved: readonly string[];
  /** Whether other fields of the plan changed, such as its checks. */
  readonly plan: boolean;
  /** Whether the text of the page of a plan changed. */
  readonly text: boolean;
}

type NetChange = HashChange & { readonly title?: string };

/** Adds what one round did to what earlier ones did. A change and its reversal cancel out. */
function addUp(
  net: Map<string, NetChange>,
  id: string,
  { before, after, title }: NetChange,
): void {
  const earlier = net.get(id);
  const from = earlier ? earlier.before : before;
  if (from === after) net.delete(id);
  else {
    net.set(id, {
      ...(from ? { before: from } : {}),
      ...(after ? { after } : {}),
      ...(title ? { title } : {}),
    });
  }
}

/** For each pair of steps that a round turned around: which came first before and after. */
function turnedPairs(rounds: readonly GrillingRound[]) {
  const pairs = new Map<
    string,
    { ids: readonly [string, string]; from?: boolean; to?: boolean }
  >();
  for (const { changes } of rounds) {
    if (!changes?.order) continue;
    const { before, after } = changes.order;
    const [was, is] = [before, after].map(
      (order) => new Map(order.map((id, i) => [id, i])),
    );
    /** Undefined if one of the two is not there. */
    const inOrder = (at: typeof was, a: string, b: string) => {
      const [i, j] = [at?.get(a), at?.get(b)];
      return i === undefined || j === undefined ? undefined : i < j;
    };
    const ids = [...new Set([...before, ...after])].sort();
    for (const [i, a] of ids.entries()) {
      for (const b of ids.slice(i + 1)) {
        const p = inOrder(was, a, b);
        const q = inOrder(is, a, b);
        if (p === q) continue;
        const key = JSON.stringify([a, b]);
        const pair = pairs.get(key) ?? { ids: [a, b] as const };
        const from = pair.from ?? p;
        pairs.set(key, {
          ids: pair.ids,
          ...(from === undefined ? {} : { from }),
          ...(q === undefined ? {} : { to: q }),
        });
      }
    }
  }
  return [...pairs.values()];
}

/** Undefined if a round was not compared, because the result would not be complete. */
export function changesOf({ rounds }: Grilling): GrillingChanges | undefined {
  const items = new Map<string, NetChange>();
  const rest = new Map<string, NetChange>();
  for (const { changes } of rounds) {
    if (!changes) return undefined;
    for (const item of changes.items) addUp(items, item.id, item);
    if (changes.plan) addUp(rest, "plan", changes.plan);
    if (changes.text) addUp(rest, "text", changes.text);
  }
  const entries = [...items];
  const onBothSides = (id: string) => {
    const net = items.get(id);
    return !net || Boolean(net.before && net.after);
  };
  const moved = turnedPairs(rounds).flatMap(({ ids, from, to }) =>
    from !== undefined &&
    to !== undefined &&
    from !== to &&
    ids.every(onBothSides)
      ? ids
      : [],
  );
  return {
    changed: entries.flatMap(([id, n]) => (n.before && n.after ? [id] : [])),
    added: entries.flatMap(([id, n]) => (n.before ? [] : [id])),
    removed: entries.flatMap(([id, { after, title }]) =>
      after ? [] : [{ id, ...(title ? { title } : {}) }],
    ),
    moved: [...new Set(moved)].sort(),
    plan: rest.has("plan"),
    text: rest.has("text"),
  };
}

/** The steps or sections that carry a mark, until the plan is executed or grilled again. */
export function markedByGrilling(
  grilling: Grilling | undefined,
): ReadonlySet<string> {
  const changes =
    grilling && !grilling.executedAt ? changesOf(grilling) : undefined;
  return new Set(
    changes
      ? [...changes.changed, ...changes.added, ...changes.moved]
      : undefined,
  );
}

export const GRILLING_MARK = "Changed during the grilling";

/** How many steps or sections are not what they were. */
export const changedCount = ({
  changed,
  added,
  removed,
  moved,
}: GrillingChanges): number =>
  new Set([...changed, ...added, ...removed.map((r) => r.id), ...moved]).size;

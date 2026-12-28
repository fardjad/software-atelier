/** What the state of a grilling means. The browser and the operations both use this. */
import type { CollectionRecordsMap } from "../../model/index.ts";
import type {
  Grilling,
  GrillingPart,
  GrillingRound,
  Question,
} from "./schemas.ts";

export const DEFAULT_ROUNDS = 5;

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

/** All questions without an answer that this grilling or an earlier one of the page asked. */
export const allOpenQuestions = (
  grilling: Grilling,
  records: CollectionRecordsMap,
): readonly string[] =>
  withoutAnswer(
    [
      ...new Set([
        ...(grilling.earlierQuestions ?? []),
        ...grilling.rounds.flatMap((r) => r.questions),
      ]),
    ],
    records,
  );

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

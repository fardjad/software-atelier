import type {
  AwaitedRecordSupport,
  CollectionRecord,
  UserRequest,
} from "../../../../model/index.ts";
import type { Decision, Question } from "./schemas.ts";

/** Lets built-in agents ask the user, with the same Question records as every other open question. */

const questionOf = (record: CollectionRecord) =>
  record.data as unknown as Question;

export const withAnswer = (
  question: Question,
  selectedOptionIds: readonly string[],
  freeText: string,
): Readonly<Record<string, unknown>> => {
  const now = new Date().toISOString();
  return {
    ...question,
    status: "answered",
    answer: { selectedOptionIds, freeText, answeredAt: now },
    updatedAt: now,
  };
};

/** The labels of options, in the order in which they were selected. */
export const labelsOf = (
  { options }: Pick<Question, "options">,
  ids: readonly string[],
): readonly string[] =>
  ids.map((id) => options.find((o) => o.id === id)?.label ?? id);

/** The answer in the words of the user, with the options as they were called then. */
export const answerText = ({ answer, options }: Question): string =>
  [
    ...(answer?.selectedLabels ??
      labelsOf({ options }, answer?.selectedOptionIds ?? [])),
    answer?.freeText.trim(),
  ]
    .filter(Boolean)
    .join(". ");

export const AWAITED_RECORDS: readonly AwaitedRecordSupport[] = [
  {
    collection: "questions",
    isSettled: (record) => questionOf(record).status === "answered",
    settledBy: (record) => questionOf(record).answer?.by,
    create: ({ title, text, options }: UserRequest) => ({
      phase: "discuss",
      title,
      prompt: text,
      kind: options.length > 0 ? "single-choice" : "free-text",
      options: options.map((o, i) => ({ id: `option-${i + 1}`, ...o })),
      status: "open",
      createdAt: new Date().toISOString(),
    }),
    read: (record) => {
      const { title, prompt, options } = questionOf(record);
      return { title, text: prompt, options };
    },
    reply: (record, { selected, text }) => {
      const question = questionOf(record);
      const ids = selected.flatMap((i) => question.options[i]?.id ?? []);
      return withAnswer(question, ids, text);
    },
    replyText: (record) => answerText(questionOf(record)),
  },
  {
    collection: "decisions",
    isSettled: (record) =>
      (record.data as unknown as Decision).status !== "proposed",
  },
];

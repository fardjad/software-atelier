/** Gives Pi the tools of Atelier. They run in the web app or in the controller. */
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { Role } from "../../../model/index.ts";
import type { ToolInfo, ToolResult } from "../atelier-tools.ts";
import type { AskCall, PlaceAnswer, SendCall } from "../protocol.ts";

const FOLDED_LINES = 8;
const MAX_CHARACTERS = 60_000;

export const FINISH_TOOL = "atelier_finish";
export const ASK_TOOL = "atelier_ask";

const FINISH: ToolInfo = {
  name: FINISH_TOOL,
  label: "Finish",
  description:
    "Saves the result of your tasks. Every task needs one. Use `done` only if everything that was asked for is done and checked, `failed` if you tried and it did not work, and `skipped` if you did not try, for example because the task needs a decision of the user. Finish each task as soon as it is done.",
  input: {
    type: "object",
    properties: {
      taskIds: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "The tasks that this is the result of",
      },
      result: { type: "string", enum: ["done", "failed", "skipped"] },
      summary: {
        type: "string",
        minLength: 1,
        description:
          "One to three sentences for the user: what you did, or why it is not done",
      },
      next: {
        type: "string",
        description:
          "What the agent of a later step has to know and cannot see in the changes",
      },
      checks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            number: { type: "integer", minimum: 1 },
            result: { type: "string", enum: ["passed", "failed", "not-run"] },
            note: { type: "string", description: "Why it did not pass or run" },
          },
          required: ["number", "result"],
          additionalProperties: false,
        },
        description:
          "What came of each check that the task lists. One that you leave out counts as not run. A task with a failed check is not `done`",
      },
      about: {
        type: "array",
        items: { type: "string" },
        description:
          "Only with `failed`, if you found a problem in earlier steps of a plan: the ids of the steps that have to be done again",
      },
    },
    required: ["taskIds", "result", "summary"],
    additionalProperties: false,
  },
};

const QUESTION = {
  type: "object",
  properties: {
    title: { type: "string", minLength: 1, description: "A few words" },
    text: {
      type: "string",
      minLength: 1,
      description: "The question, with what the user has to know about it",
    },
    options: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string", minLength: 1 },
          description: { type: "string" },
          recommended: { type: "boolean" },
        },
        required: ["label"],
        additionalProperties: false,
      },
      description: "The possible answers. The user can also write one",
    },
  },
  required: ["title", "text"],
  additionalProperties: false,
} as const;

const ASK: ToolInfo = {
  name: ASK_TOOL,
  label: "Ask",
  description:
    "Asks the user for a decision or a fact that you cannot find out yourself, and waits for the answer. Before you ask, finish your other tasks, and everything else that does not depend on the answer. Look first whether the question exists already, and pass its id in that case.",
  input: {
    type: "object",
    properties: {
      taskIds: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        description: "The tasks that need the answer",
      },
      question: QUESTION,
      more: {
        type: "array",
        items: QUESTION,
        description:
          "Other questions that the same tasks need. Ask everything together that does not depend on another answer",
      },
      id: {
        type: "string",
        description: "Instead of `question`: one that is open already",
      },
      pages: {
        type: "array",
        items: { type: "string" },
        description:
          "Slugs of pages that you cannot finish before the answer. They are marked as waiting",
      },
    },
    required: ["taskIds"],
    additionalProperties: false,
  },
};

const PROJECT_FILES: ToolInfo = {
  name: "atelier_project_files",
  label: "Project files",
  description:
    "Takes the project files for you, so that nobody changes them while checks run, and waits until they are free. Use it before you run tests or other checks for a task, also if the researcher runs them, and give them back as soon as you know the results. You do not need it to read files, and you get the files on your own when you change one.",
  input: {
    type: "object",
    properties: {
      take: {
        type: "boolean",
        description: "True to take them, and false to give them back",
      },
    },
    required: ["take"],
    additionalProperties: false,
  },
};

const HELPER_PREFIX = "atelier_ask_";

/** The tools whose results the controller records itself. */
export const isRecordedElsewhere = (name: string): boolean =>
  name === FINISH_TOOL || name === ASK_TOOL || name.startsWith(HELPER_PREFIX);

const helperTool = ({ id, name, answersAgents }: Role): ToolInfo => ({
  name: `${HELPER_PREFIX}${id}`,
  label: `Ask the ${name.toLowerCase()}`,
  description: `Sends the ${name.toLowerCase()} with a question and waits for a short answer. It looks in its own context, so what it reads does not fill yours. It knows nothing about your task, so say everything that it needs, such as commands, file names, and a timeout of at least 600s (never 120s) for long verification runs. ${answersAgents ?? ""}`,
  input: {
    type: "object",
    properties: {
      question: {
        type: "string",
        minLength: 1,
        description: "For example: Run the tests. Which ones fail, and why?",
      },
    },
    required: ["question"],
    additionalProperties: false,
  },
});

/** Rejects when the user stops the agent, whatever the promise does. */
const unlessStopped = <T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> =>
  new Promise((resolve, reject) => {
    const stop = () => reject(new Error("The user stopped this."));
    if (signal?.aborted) stop();
    signal?.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject);
  });

const plain = (content: readonly { readonly type: string }[]): string =>
  content
    .map((c) => ("text" in c && typeof c.text === "string" ? c.text : ""))
    .join("");

/** The input in one line, for a person. */
export const describeInput = (input: unknown): string => {
  if (typeof input !== "object" || !input) return "";
  const { question } = input as AskCall;
  if (typeof question?.title === "string") return question.title;
  return Object.values(input)
    .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
    .join(" ")
    .replaceAll(/\s+/g, " ")
    .slice(0, 160);
};

export function addAtelierTools(
  pi: ExtensionAPI,
  tools: readonly ToolInfo[],
  helpers: readonly Role[],
  call: (name: string, input: unknown) => Promise<unknown>,
  ask: (
    input: AskCall,
    ctx: ExtensionContext,
    signal: AbortSignal | undefined,
  ) => Promise<string>,
  /** Waits for the project files, and says what to know about them. */
  takeFiles: (signal: AbortSignal | undefined) => Promise<string | undefined>,
): void {
  const add = (
    { name, label, description, input, output, complete }: ToolInfo,
    run: (
      params: unknown,
      ctx: ExtensionContext,
      signal: AbortSignal | undefined,
    ) => Promise<ToolResult & { last?: boolean }>,
    alone = false,
  ) =>
    pi.registerTool({
      name,
      label,
      description,
      parameters: input as never,
      // A script gets the data then, and the model the text.
      ...(output ? { outputSchema: output as never } : {}),
      // What comes before in the same answer has to be done first.
      ...(alone ? { executionMode: "sequential" as const } : {}),
      execute: async (_id, params, signal, _onUpdate, ctx) => {
        const { text, data, last } = await run(params, ctx, signal);
        return {
          content: [
            {
              type: "text",
              text:
                !complete && text.length > MAX_CHARACTERS
                  ? `${text.slice(0, MAX_CHARACTERS)}\n\n(${text.length - MAX_CHARACTERS} more characters. Ask for less at once.)`
                  : text,
            },
          ],
          details: undefined,
          ...(output ? { structuredContent: data as never } : {}),
          ...(last ? { terminate: true } : {}),
        };
      },
      renderCall: (args, theme) =>
        new Text(
          `${theme.fg("toolTitle", theme.bold(label))} ${theme.fg("accent", describeInput(args))}`,
          0,
          0,
        ),
      renderResult: (output, { expanded }, theme) => {
        const lines = plain(output.content).split("\n");
        const hidden = expanded ? 0 : lines.length - FOLDED_LINES;
        const shown = hidden > 1 ? lines.slice(0, FOLDED_LINES) : lines;
        return new Text(
          [
            ...shown.map((l) => theme.fg("toolOutput", l)),
            ...(hidden > 1
              ? [theme.fg("muted", `${hidden} more lines (ctrl+o to expand)`)]
              : []),
          ].join("\n"),
          0,
          0,
        );
      },
    });

  for (const tool of tools) {
    add(
      tool,
      async (input) =>
        (await call("tool", { name: tool.name, input })) as ToolResult,
    );
  }
  for (const helper of helpers) {
    add(helperTool(helper), async (input, _ctx, signal) => {
      const { question } = input as SendCall;
      const sent = call("send", { roleId: helper.id, question });
      return { text: String(await unlessStopped(sent, signal)) };
    });
  }
  add(PROJECT_FILES, async (input, _ctx, signal) => {
    if ((input as { readonly take: boolean }).take) {
      const note = await takeFiles(signal);
      return { text: note ?? "Nobody else changes project files now." };
    }
    const { kept, note } = (await call("place", {
      release: true,
    })) as PlaceAnswer;
    return {
      text:
        note ??
        (kept
          ? "You keep them until your task is done, because the task changes project files."
          : "Others can change project files again."),
    };
  });
  add(
    ASK,
    async (input, ctx, signal) => ({
      text: await ask(input as AskCall, ctx, signal),
    }),
    true,
  );
  add(
    FINISH,
    async (input) => {
      const outcome = (await call("finish", input)) as {
        readonly remaining?: readonly string[];
        readonly withdrawn?: readonly { taskId: string; reason: string }[];
      } | null;
      const remaining = outcome?.remaining ?? [];
      const notes = (outcome?.withdrawn ?? []).map(
        (w) => `${w.taskId} was withdrawn: ${w.reason}`,
      );
      return {
        text: [
          "Saved.",
          ...notes,
          remaining.length > 0
            ? `You still have: ${remaining.join(", ")}`
            : "You have no open task.",
        ].join("\n"),
        last: remaining.length === 0,
      };
    },
    true,
  );
}

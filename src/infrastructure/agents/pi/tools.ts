/** Gives Pi the tools of Atelier. They run in the web app or in the controller. */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { ToolInfo } from "../atelier-tools.ts";

const FOLDED_LINES = 8;
const MAX_CHARACTERS = 60_000;

export const FINISH_TOOL = "atelier_finish";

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
    },
    required: ["taskIds", "result", "summary"],
    additionalProperties: false,
  },
};

const plain = (content: readonly { readonly type: string }[]): string =>
  content
    .map((c) => ("text" in c && typeof c.text === "string" ? c.text : ""))
    .join("");

/** The input in one line, for a person. */
export const describeInput = (input: unknown): string => {
  if (typeof input !== "object" || !input) return "";
  return Object.values(input)
    .map((v) => (typeof v === "string" ? v : JSON.stringify(v)))
    .join(" ")
    .replaceAll(/\s+/g, " ")
    .slice(0, 160);
};

export const atelierToolNames = (tools: readonly ToolInfo[]): string[] => [
  ...tools.map((t) => t.name),
  FINISH_TOOL,
];

export function addAtelierTools(
  pi: ExtensionAPI,
  tools: readonly ToolInfo[],
  call: (name: string, input: unknown) => Promise<unknown>,
): void {
  const add = (
    { name, label, description, input }: ToolInfo,
    run: (params: unknown) => Promise<{ text: string; last?: boolean }>,
  ) =>
    pi.registerTool({
      name,
      label,
      description,
      parameters: input as never,
      execute: async (_id, params) => {
        const { text, last } = await run(params);
        return {
          content: [
            {
              type: "text",
              text:
                text.length > MAX_CHARACTERS
                  ? `${text.slice(0, MAX_CHARACTERS)}\n\n(${text.length - MAX_CHARACTERS} more characters. Ask for less at once.)`
                  : text,
            },
          ],
          details: undefined,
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
    add(tool, async (input) => {
      const result = await call("tool", { name: tool.name, input });
      return {
        text:
          typeof result === "string" ? result : JSON.stringify(result, null, 1),
      };
    });
  }
  add(FINISH, async (input) => {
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
  });
}

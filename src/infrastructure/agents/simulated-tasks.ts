/** The agents, settings, and tasks of the simulation. None of this comes from the workspace. */
import type {
  AgentInfo,
  AgentSettings,
  Entry,
  McpServer,
  ModelAccess,
  TaskGroup,
} from "./model.ts";

const MINUTE = 60_000;

export const AGENTS: readonly AgentInfo[] = [
  {
    id: "assistant",
    name: "Assistant",
    work: "Chat, questions about the project, and small mixed requests",
    capabilities: ["general"],
    systemInstructions:
      "You help with whatever the user asks. Answer from the workspace and the project, and say where you found it. If a request needs a decision, ask the user instead of deciding.",
  },
  {
    id: "architect",
    name: "Architect",
    work: "Decisions, grilling, design, plans, and hard code steps",
    capabilities: ["reason", "implement-hard"],
    systemInstructions:
      "You weigh options and find what is missing. Record open choices as questions, and never accept a decision without something the user said. Send the scout when you expect a lot of output.",
  },
  {
    id: "scout",
    name: "Scout",
    work: "Finds things out in sources, logs, and code, and reports back",
    capabilities: ["research"],
    systemInstructions:
      "Answer the question you were sent with. Be short, quote exactly, and say where the full text is. Do not edit files, do not decide, and say so if sources contradict each other.",
  },
  {
    id: "editor",
    name: "Editor",
    work: "Simple comments, applying decisions, and documentation",
    capabilities: ["author"],
    systemInstructions:
      "You change pages and documentation as asked. Do not accept decisions, delete pages, or change a plan. If something needs a decision, finish the rest and say what you left open.",
  },
  {
    id: "implementer",
    name: "Implementer",
    work: "Code steps with a known approach",
    capabilities: ["implement"],
    systemInstructions:
      "You implement one plan step and run its checks. If the step turns out to be harder than planned, stop and say why. Send the scout for full test runs.",
  },
  {
    id: "reviewer",
    name: "Reviewer",
    work: "Plans, risky code, and contradictions between pages",
    capabilities: ["review"],
    systemInstructions:
      "You look for what others missed. Report each problem with a place and an example. Do not fix anything yourself.",
  },
];

const SMALL = "example/small";
const MEDIUM = "example/medium";
const STRONG = "example/strong";
const LOCAL = "local/no-price";

export const MODELS = [
  { id: SMALL, price: "$0.25 in and $1.25 out, per million tokens" },
  { id: MEDIUM, price: "$3 in and $15 out, per million tokens" },
  { id: STRONG, price: "$15 in and $75 out, per million tokens" },
  { id: LOCAL, price: "unknown" },
];

/** In dollars per million tokens. Cached input costs a tenth. */
const PRICES: Readonly<
  Record<string, readonly [input: number, output: number]>
> = { [SMALL]: [0.25, 1.25], [MEDIUM]: [3, 15], [STRONG]: [15, 75] };

export function costOf(
  model: string,
  tokens: TaskGroup["tokens"],
): number | null {
  const price = PRICES[model];
  if (!price) return null;
  return (
    ((tokens.input - tokens.cached * 0.9) * price[0] +
      tokens.output * price[1]) /
    1_000_000
  );
}

const TEST_LOG = `$ bun test
src/limits.test.ts:
(pass) uses the limit from the settings
(fail) falls back to the default
  Expected: 10
  Received: 15
      at src/limits.test.ts:41:26
... 1,204 more lines
 212 pass
 1 fail`;

const setup = (
  model: string,
  min: number,
  max: number,
  rest: Partial<AgentSettings> = {},
): AgentSettings => ({
  active: true,
  additionalInstructions: "",
  model,
  thinking: "off",
  shell: true,
  min,
  max,
  idleMinutes: 30,
  costLimit: 1,
  mcpTools: {},
  skillsOff: [],
  ...rest,
});

const say = (text: string): Step => ({ kind: "text", text });
const tool = (
  name: string,
  input: string,
  output: string,
): Extract<Entry, { readonly kind: "tool" }> => ({
  kind: "tool",
  name,
  input,
  output,
});

/** What each server offers once it is connected. */
export const MCP_TOOLS: Readonly<Record<string, readonly string[]>> = {
  confluence: [
    "search",
    "get_page",
    "get_comments",
    "create_page",
    "update_page",
    "delete_page",
  ],
  jira: [
    "search_issues",
    "get_issue",
    "create_issue",
    "add_comment",
    "change_status",
  ],
  browser: ["open_page", "click", "take_screenshot"],
};

export const freshMcpServers = (): McpServer[] => [
  {
    name: "confluence",
    address: "https://mcp.example.com/confluence",
    status: "connected",
    login: true,
    tools: MCP_TOOLS.confluence ?? [],
  },
  {
    name: "jira",
    address: "https://mcp.example.com/jira",
    status: "signed-out",
    login: true,
    tools: [],
    problem: "The login expired.",
  },
  {
    name: "browser",
    address: "bunx example-browser-mcp",
    status: "failed",
    login: false,
    tools: [],
    problem: "The program ended right after it started.",
  },
];

export const SKILLS = ["git-commit-hygiene", "test-hygiene", "safe-dotenv"];

export const freshKnownTools = () => ({
  skills: SKILLS,
  mcpTools: Object.fromEntries(freshMcpServers().map((s) => [s.name, s.tools])),
});

export const freshModelAccess = (): ModelAccess => ({
  address: "https://openrouter.ai/api/v1",
  source: "key",
  hasKey: true,
  status: "works",
  checkedAt: Date.now(),
});

export const KEY_EXTENSIONS = ["company-login"];

export const freshSettings = (): Record<string, AgentSettings> => ({
  assistant: setup(LOCAL, 1, 3),
  architect: setup(STRONG, 0, 1, { thinking: "high", costLimit: 5 }),
  scout: setup(SMALL, 0, 2, {
    costLimit: 0.25,
    skillsOff: ["git-commit-hygiene"],
    mcpTools: {
      confluence: ["search", "get_page", "get_comments"],
      // Someone on the team uses this server, but it is not on this machine.
      "error-tracker": ["search_errors"],
    },
  }),
  editor: setup(SMALL, 0, 2, {
    additionalInstructions: "Write in British English.",
    costLimit: 0.25,
  }),
  implementer: setup(MEDIUM, 0, 1, {
    thinking: "low",
    costLimit: 2,
    mcpTools: { confluence: [] },
  }),
  reviewer: setup(STRONG, 0, 1, { thinking: "medium", costLimit: 2 }),
});

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** What the scripted model does next. "{answer}" stands for the last answer of the user. */
export type Step =
  | Extract<Entry, { readonly kind: "text" | "tool" | "question" | "result" }>
  | {
      readonly kind: "check-off";
      readonly index: number;
      readonly status: "done" | "failed";
    }
  | {
      readonly kind: "send-scout";
      readonly question: string;
      readonly steps: readonly Step[];
    };

export type SimGroup = Mutable<Omit<TaskGroup, "tasks">> & {
  tasks: { label: string; status: "open" | "done" | "failed" }[];
  readonly steps: readonly Step[];
  readonly text: string;
  /** What the instance gets from earlier tasks. */
  readonly handover?: Extract<Entry, { readonly kind: "handover" }>;
  /** A group that has to be done first. */
  readonly after?: string;
  /** It edits files of the project, such as code or documentation. */
  readonly changesFiles?: boolean;
  /** The page that it changes. */
  readonly page?: string;
  /** The instance that sent this scout. */
  readonly sentBy?: string;
};

export const newGroup = (
  w: Pick<SimGroup, "id" | "agentId" | "title" | "source"> & Partial<SimGroup>,
): SimGroup => ({
  status: "ready",
  tasks: [{ label: w.title, status: "open" }],
  tokens: { input: 0, cached: 0, output: 0 },
  cost: 0,
  steps: [],
  text: w.title,
  ...w,
});

const SCOUT_QUESTION =
  "Run the tests. Which ones fail, and what is the first error?";
const SCOUT_STEPS: readonly Step[] = [
  tool("Run", "bun test", TEST_LOG),
  {
    kind: "result",
    status: "done",
    text: "One of 213 tests fails: “falls back to the default” in `src/limits.test.ts:41`. Expected 10, received 15. The full log is in `run-0412.log`.",
  },
];

export function seedGroups(now: number): SimGroup[] {
  return [
    newGroup({
      id: "w-source",
      agentId: "scout",
      title: "What does the security guideline say?",
      source: "source",
      status: "done",
      instanceId: "scout-1",
      startedAt: now - 32 * MINUTE,
      endedAt: now - 31 * MINUTE,
      tokens: { input: 18_800, cached: 2_000, output: 240 },
      cost: 0.005,
      log: [
        {
          kind: "task",
          title: "What does the security guideline say?",
          source: "source",
          text: "What does the security guideline say about sessions?",
        },
        tool(
          "Confluence",
          "session timeout",
          "Security guideline, section 4.2",
        ),
        {
          kind: "result",
          status: "done",
          text: "“Sessions with personal data end after 10 minutes without activity.” Security guideline, section 4.2.",
        },
      ],
    }),
    newGroup({
      id: "w-failed",
      agentId: "implementer",
      title: "Move the session check",
      source: "plan step 5",
      status: "failed",
      instanceId: "implementer-1",
      startedAt: now - 55 * MINUTE,
      endedAt: now - 49 * MINUTE,
      tokens: { input: 96_000, cached: 71_000, output: 5_400 },
      cost: 0.18,
      log: [
        {
          kind: "task",
          title: "Move the session check",
          source: "plan step 5",
          text: "Move the session check",
        },
        {
          kind: "result",
          status: "failed",
          text: "This needs a change to how requests are locked, which the plan does not cover. It is a step for the architect.",
        },
      ],
    }),
    newGroup({
      id: "w-chat",
      agentId: "assistant",
      title: "Chat",
      source: "you",
      status: "done",
      instanceId: "assistant-1",
      startedAt: now - 24 * MINUTE,
      endedAt: now - 23 * MINUTE,
      tokens: { input: 12_700, cached: 4_000, output: 380 },
      cost: null,
    }),
    newGroup({
      id: "w-decide",
      agentId: "architect",
      title: "How long should a session last?",
      source: "your answer to a question",
      text: "The user answered: a session should end after a while. Record the decision.",
      steps: [
        say(
          "The answer does not say how long. The page **Session limits** says 15 minutes, and the security guideline says 10.",
        ),
        {
          kind: "question",
          text: "The two sources disagree. Which limit should apply?",
          options: ["10 minutes", "15 minutes"],
        },

        tool(
          "Save decision",
          "Sessions end after: {answer}",
          "Accepted, linked to your answer",
        ),
        {
          kind: "result",
          status: "done",
          text: "Recorded your decision: {answer}. An editor applies it to the pages.",
          changed: ["Decision: Session limit"],
        },
      ],
    }),
    newGroup({
      id: "w-edit",
      agentId: "editor",
      title: "Use 10 instead of 15 minutes",
      source: "3 comments on Session limits",
      page: "session-limits",
      tasks: [
        { label: "Change the limit in the summary", status: "open" },
        { label: "Change the limit in the diagram", status: "open" },
        { label: "Is 10 minutes too short for support?", status: "open" },
      ],
      text: "1. Change the limit in the summary\n2. Change the limit in the diagram\n3. Is 10 minutes too short for support?",
      steps: [
        tool(
          "Read page",
          "session-limits",
          "# Session limits\n\nA session ends after 15 minutes without activity.\n…",
        ),
        tool(
          "Edit page",
          "session-limits",
          "- A session ends after 15 minutes without activity.\n+ A session ends after 10 minutes without activity.",
        ),
        { kind: "check-off", index: 0, status: "done" },

        tool("Edit diagram", "session-lifecycle", "- 15 minutes\n+ 10 minutes"),
        { kind: "check-off", index: 1, status: "done" },
        say(
          "The third comment asks whether the limit is right. That is a decision, so I leave it open.",
        ),
        { kind: "check-off", index: 2, status: "failed" },
        {
          kind: "result",
          status: "done",
          text: "Changed the limit in the summary and the diagram. One comment is still open, because it needs your decision.",
          changed: ["Page: Session limits", "Diagram: Session lifecycle"],
        },
      ],
    }),
    newGroup({
      id: "w-code",
      agentId: "implementer",
      title: "Read the limit from the settings",
      source: "plan step 2",
      changesFiles: true,
      text: "Replace the fixed limit in the code. Done when the tests pass and a missing setting uses the default.",
      handover: {
        kind: "handover",
        from: "plan step 1, editor-1",
        text: "The setting is called `session.limitMinutes`. Its default is 10.",
        changed: ["docs/settings.md"],
      },
      steps: [
        tool(
          "Search",
          "limitMinutes",
          "src/session.ts:18: const LIMIT = 15\nsrc/limits.test.ts:41: expect(limit({})).toBe(10)",
        ),
        tool(
          "Edit",
          "src/session.ts",
          "- const LIMIT = 15\n+ const limit = settings.session?.limitMinutes ?? 15",
        ),
        say(
          "The change is in place. The full test run is long, so I send the scout.",
        ),

        {
          kind: "send-scout",
          question: SCOUT_QUESTION,
          steps: SCOUT_STEPS,
        },
        say("The default in the code is still 15. I change it to 10."),
        tool(
          "Edit",
          "src/session.ts",
          "- settings.session?.limitMinutes ?? 15\n+ settings.session?.limitMinutes ?? 10",
        ),
        tool("Run", "bun test src/limits.test.ts", "3 pass\n0 fail"),
        {
          kind: "result",
          status: "done",
          text: "The limit comes from `session.limitMinutes`, with 10 as the default. Import `sessionLimit()` to use it elsewhere.",
          changed: ["src/session.ts"],
        },
      ],
    }),
    newGroup({
      id: "w-edit-4",
      agentId: "editor",
      title: "Set the limit to 15 minutes",
      source: "comment on Session limits",
      page: "session-limits",
      handover: {
        kind: "handover",
        from: "editor-1, which just changed this page",
        text: "You asked to use 10 instead of 15 minutes. The summary and the diagram now say 10.",
        changed: ["Page: Session limits", "Diagram: Session lifecycle"],
      },
      steps: [
        {
          kind: "question",
          text: "This contradicts your earlier comment, which asked for 10 minutes. Which one is right?",
          options: ["Keep 10 minutes", "Change it to 15 minutes"],
        },
        {
          kind: "result",
          status: "done",
          text: "Your answer: {answer}. The page and the diagram follow it.",
        },
      ],
    }),
    newGroup({
      id: "w-edit-2",
      agentId: "editor",
      title: "Explain the new setting",
      source: "comment on Settings",
      page: "settings",
      steps: [
        tool("Read page", "settings", "# Settings\n…"),
        tool(
          "Edit page",
          "settings",
          "Not saved. You changed the page in the browser since I read it.",
        ),
        tool(
          "Read page",
          "settings",
          "# Settings\n\nThe settings of the project are in one file.\n…",
        ),
        tool(
          "Edit page",
          "settings",
          "+ `session.limitMinutes`: when a session ends",
        ),
        {
          kind: "result",
          status: "done",
          text: "Explained `session.limitMinutes` on the page.",
          changed: ["Page: Settings"],
        },
      ],
    }),
    newGroup({
      id: "w-edit-3",
      agentId: "editor",
      title: "Fix the broken link",
      source: "comment on Overview",
      page: "overview",
      steps: [
        tool(
          "Edit page",
          "overview",
          "- [Limits](page:limits)\n+ [Limits](page:session-limits)",
        ),
        {
          kind: "result",
          status: "done",
          text: "The link works again.",
          changed: ["Page: Overview"],
        },
      ],
    }),
    newGroup({
      id: "w-code-2",
      agentId: "implementer",
      title: "Show the remaining time",
      source: "plan step 3",
      text: "Show a warning one minute before the session ends.",
      after: "w-code",
      changesFiles: true,
      handover: {
        kind: "handover",
        from: "plan step 2, implementer-1",
        text: "Import `sessionLimit()` to get the limit.",
        changed: ["src/session.ts"],
      },
      steps: [
        tool("Read", "src/session.ts", "export function sessionLimit() { … }"),
        tool("Edit", "src/warning.tsx", "+ <SessionWarning />"),
        tool("Run", "bun test src/warning.test.ts", "4 pass\n0 fail"),
        {
          kind: "result",
          status: "done",
          text: "A warning appears one minute before the session ends.",
          changed: ["src/warning.tsx"],
        },
      ],
    }),
    newGroup({
      id: "w-review",
      agentId: "reviewer",
      title: "Review the new limit",
      source: "plan step 4",
      after: "w-code-2",
      handover: {
        kind: "handover",
        from: "plan step 3, implementer-1",
        text: "A warning appears one minute before the session ends.",
        changed: ["src/warning.tsx"],
      },
      steps: [
        tool("Read changes", "plan steps 2 and 3", "2 files, 31 lines"),
        say(
          "The warning does not disappear when the user becomes active again.",
        ),
        {
          kind: "result",
          status: "done",
          text: "One problem: the warning stays visible after the session was extended (`src/warning.tsx:22`).",
        },
      ],
    }),
  ];
}

/** Every tool that a step names. */
export function toolNames(steps: readonly Step[]): string[] {
  return steps.flatMap((s) =>
    s.kind === "tool"
      ? [s.name]
      : s.kind === "send-scout"
        ? toolNames(s.steps)
        : [],
  );
}

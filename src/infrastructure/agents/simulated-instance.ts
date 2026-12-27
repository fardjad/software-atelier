/**
 * The process of one simulated instance. It runs the real interface of Pi with a model that
 * follows a script, and draws into the browser instead of a terminal. The model cannot read or
 * change anything, because all of its tools are simulated as well.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  type FauxContentBlock,
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  type ExtensionAPI,
  InteractiveMode,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import { type Terminal, Text, type TUI } from "@earendil-works/pi-tui";
import type {
  FromInstance,
  InstanceSetup,
  ToInstance,
} from "./instance-protocol.ts";
import type { Entry } from "./model.ts";
import { createPiFilter, RELOAD_COMMAND } from "./pi-filter.ts";
import type { Step } from "./simulated-tasks.ts";

const STEP_MS = 700;
const TOKENS_PER_SECOND = 80;
const FOLDED_LINES = 8;
const OWN_ANSWER = "Something else…";

const setup: InstanceSetup = JSON.parse(process.argv[2] ?? "null");
const send = (message: FromInstance) => process.send?.(message);
// The server is gone, so nobody can reach this instance anymore.
process.on("disconnect", () => {
  rmSync(setup.home, { recursive: true, force: true });
  process.exit(0);
});

let todo: Step[] = [];
let mode: "idle" | "task" | "chat" = "idle";
let taskPrompt = "";
let result: Extract<Entry, { readonly kind: "result" }> | undefined;
let lastAnswer = "";
let scoutAnswered: ((text: string) => void) | undefined;
/** The step that the current tool call belongs to. */
let current: Step | undefined;

// --- The scripted model ---

const plain = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .map((c: { text?: unknown }) =>
            typeof c.text === "string" ? c.text : "",
          )
          .join("")
      : "";

/** What a person typed, without the full text of a skill. */
const typed = (content: unknown): string => {
  const text = plain(content);
  const skill = /^<skill name="([^"]+)"/.exec(text)?.[1];
  return skill ? `/skill:${skill}` : text;
};

const answerTo = (text: string) =>
  text.startsWith("/skill:")
    ? `This is a simulated answer. A real agent would now follow the skill \`${text.slice(7)}\`.`
    : `This is a simulated answer to: “${text.length > 200 ? `${text.slice(0, 200)}…` : text}”`;

const resultText = (r: NonNullable<typeof result>) =>
  [
    `**${r.status === "done" ? "Done" : "Not done"}**`,
    r.text,
    ...(r.changed ? [`Changed: ${r.changed.join(", ")}`] : []),
  ].join("\n\n");

const respond: FauxResponseFactory = (context) => {
  faux.appendResponses([respond]);
  const messages = context.messages as readonly {
    role: string;
    content?: unknown;
  }[];
  const last = messages.findLastIndex((m) => m.role === "assistant");
  const said = messages
    .slice(last + 1)
    .filter((m) => m.role === "user")
    .map((m) => typed(m.content));
  if (said.some((t) => t.startsWith("<conversation>"))) {
    return fauxAssistantMessage("A simulated summary of the conversation.");
  }
  const parts: FauxContentBlock[] = said
    .filter((t) => t !== taskPrompt)
    .map((t) => fauxText(answerTo(t)));
  while (todo.length > 0) {
    const step = JSON.parse(
      JSON.stringify(todo.shift()).replaceAll(
        "{answer}",
        JSON.stringify(lastAnswer).slice(1, -1),
      ),
    ) as Step;
    if (step.kind === "text") {
      parts.push(fauxText(step.text));
    } else if (step.kind === "result") {
      result = step;
      parts.push(fauxText(resultText(step)));
    } else {
      current = step;
      const call =
        step.kind === "tool"
          ? fauxToolCall(toolId(step.name), { input: step.input })
          : step.kind === "question"
            ? fauxToolCall("ask_user", { input: step.text })
            : step.kind === "send-scout"
              ? fauxToolCall("send_scout", { input: step.question })
              : fauxToolCall("check_off", {
                  input: `Task ${step.index + 1}: ${step.status === "done" ? "done" : "left open"}`,
                });
      return fauxAssistantMessage([...parts, call], { stopReason: "toolUse" });
    }
  }
  return fauxAssistantMessage(parts.length > 0 ? parts : "Done.");
};

const faux = fauxProvider({
  tokensPerSecond: TOKENS_PER_SECOND,
  models: setup.models.map((id) => ({
    id,
    name: id,
    reasoning: true,
    contextWindow: 200_000,
  })),
});
faux.setResponses([respond]);

// --- The simulated tools ---

const toolId = (name: string) =>
  `simulated_${name.toLowerCase().replaceAll(" ", "_")}`;

const sleep = (ms: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("Stopped"));
    });
  });

const colored = (line: string, theme: Theme) =>
  line.startsWith("+ ")
    ? theme.fg("toolDiffAdded", line)
    : line.startsWith("- ")
      ? theme.fg("toolDiffRemoved", line)
      : theme.fg("toolOutput", line);

function simulatedAgent(pi: ExtensionAPI): void {
  const addTool = (
    name: string,
    label: string,
    run: (
      input: string,
      signal: AbortSignal | undefined,
      ctx: Parameters<
        Parameters<ExtensionAPI["registerTool"]>[0]["execute"]
      >[4],
    ) => Promise<string>,
  ) =>
    pi.registerTool({
      name,
      label,
      description: `${label} (simulated)`,
      parameters: {
        type: "object",
        properties: { input: { type: "string" } },
        required: ["input"],
      } as never,
      execute: async (_id, params, signal, _onUpdate, ctx) => ({
        content: [
          {
            type: "text",
            text: await run((params as { input: string }).input, signal, ctx),
          },
        ],
        details: undefined,
      }),
      renderCall: (args, theme) =>
        new Text(
          `${theme.fg("toolTitle", theme.bold(label))} ${theme.fg("accent", (args as { input?: string }).input ?? "")}`,
          0,
          0,
        ),
      renderResult: (output, { expanded }, theme) => {
        const lines = plain(output.content).split("\n");
        const hidden = expanded ? 0 : lines.length - FOLDED_LINES;
        const shown = hidden > 1 ? lines.slice(0, FOLDED_LINES) : lines;
        return new Text(
          [
            ...shown.map((l) => colored(l, theme)),
            ...(hidden > 1
              ? [theme.fg("muted", `${hidden} more lines (ctrl+o to expand)`)]
              : []),
          ].join("\n"),
          0,
          0,
        );
      },
    });

  for (const name of new Set(setup.tools)) {
    addTool(toolId(name), name, async (input, signal) => {
      const output = current?.kind === "tool" ? current.output : "";
      await sleep(STEP_MS, signal);
      send({ type: "entry", entry: { kind: "tool", name, input, output } });
      return output;
    });
  }
  addTool("check_off", "Check off", async (_input, signal) => {
    const step = current;
    await sleep(STEP_MS / 2, signal);
    if (step?.kind === "check-off") {
      send({ type: "check-off", index: step.index, status: step.status });
    }
    return "Saved";
  });
  addTool("send_scout", "Scout", async (question, signal) => {
    const steps = current?.kind === "send-scout" ? current.steps : [];
    send({ type: "send-scout", question, steps });
    return new Promise<string>((resolve, reject) => {
      scoutAnswered = resolve;
      signal?.addEventListener("abort", () => reject(new Error("Stopped")));
    });
  });
  addTool("ask_user", "Ask you", async (text, signal, ctx) => {
    const options = current?.kind === "question" ? current.options : [];
    send({ type: "entry", entry: { kind: "question", text, options } });
    const dialog = signal ? { signal } : {};
    const chosen = await ctx.ui.select(text, [...options, OWN_ANSWER], dialog);
    const answer =
      chosen === OWN_ANSWER
        ? await ctx.ui.input(text, "Your answer", dialog)
        : chosen;
    if (!answer) {
      // Esc closes the question, which is how you stop a task.
      ctx.abort();
      throw new Error("Stopped");
    }
    lastAnswer = answer;
    send({ type: "answer", text: answer });
    return answer;
  });

  pi.on("session_start", (event, ctx) => {
    // An animation would make a screen reader repeat it all the time.
    ctx.ui.setWorkingIndicator({ frames: ["●"] });
    if (event.reason === "new") send({ type: "cleared" });
  });
  pi.on("message_start", ({ message }) => {
    if (message.role !== "user") return;
    const text = typed(message.content);
    if (mode === "task" && text === taskPrompt) return;
    if (mode === "idle") {
      mode = "chat";
      send({ type: "chat", text });
    }
    send({ type: "entry", entry: { kind: "user", text } });
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    const { usage } = message;
    send({
      type: "usage",
      input: usage.input + usage.cacheRead + usage.cacheWrite,
      cached: usage.cacheRead,
      output: usage.output,
      context: usage.totalTokens,
    });
    if (message.stopReason === "aborted" || message.stopReason === "error") {
      return;
    }
    for (const part of message.content) {
      if (part.type !== "text") continue;
      if (result && part.text === resultText(result)) continue;
      send({ type: "entry", entry: { kind: "text", text: part.text } });
    }
  });
  pi.on("agent_settled", ({ aborted }) => {
    if (mode === "idle") return;
    finish(
      aborted
        ? {
            kind: "result",
            status: "closed",
            text: "You stopped this. Changes made so far stay, and you can send it again.",
          }
        : (result ?? { kind: "result", status: "done", text: "" }),
    );
  });
}

function finish(entry: NonNullable<typeof result>): void {
  mode = "idle";
  todo = [];
  result = undefined;
  taskPrompt = "";
  send({ type: "end", result: entry });
}

// --- The terminal, which is in the browser ---

let size = { cols: 100, rows: 30 };
let visible = false;
let pending = "";
let onInput = (_data: string) => {};
let onResize = () => {};
let tui: TUI | undefined;

/** The modes of the terminal that Pi turned on, such as the full screen and the mouse. */
const modes = new Set<string>();

const write = (data: string) => {
  for (const part of data.split("\x1b[?").slice(1)) {
    const mode = String(Number.parseInt(part, 10));
    if (part.startsWith(`${mode}h`)) modes.add(mode);
    else if (part.startsWith(`${mode}l`)) modes.delete(mode);
  }
  if (!visible) return;
  if (!pending) {
    setTimeout(() => {
      send({ type: "draw", data: pending });
      pending = "";
    }, 8);
  }
  pending += data;
};

const terminal: Terminal = {
  start: (input, resize) => {
    onInput = input;
    onResize = resize;
  },
  stop: () => {},
  drainInput: async () => {},
  write,
  get columns() {
    return size.cols;
  },
  get rows() {
    return size.rows;
  },
  get kittyProtocolActive() {
    return false;
  },
  moveBy: (n) => {
    if (n !== 0) write(n > 0 ? `\x1b[${n}B` : `\x1b[${-n}A`);
  },
  hideCursor: () => write("\x1b[?25l"),
  showCursor: () => write("\x1b[?25h"),
  clearLine: () => write("\x1b[K"),
  clearFromCursor: () => write("\x1b[J"),
  clearScreen: () => write("\x1b[2J\x1b[H"),
  setTitle: () => {},
  setProgress: () => {},
  setProgramStatus: () => {},
};

// --- Start ---

const agentDir = join(setup.home, "pi");
const modelRuntime = await ModelRuntime.create({
  authPath: join(agentDir, "auth.json"),
  modelsPath: join(agentDir, "models.json"),
});
modelRuntime.registerNativeProvider(faux.provider);
const settingsManager = SettingsManager.inMemory({
  quietStartup: true,
  doubleEscapeAction: "none",
  // One line for each step of the wheel is slow, and browsers move about three.
  fullscreenWheelScrollLines: 3,
  terminal: { hyperlinks: true },
});
const runtime = await createAgentSessionRuntime(
  async ({ cwd, sessionManager, sessionStartEvent }) => {
    const services = await createAgentSessionServices({
      cwd,
      agentDir,
      modelRuntime,
      settingsManager,
      resourceLoaderOptions: {
        // Extensions of the project would run for real. The two below are still loaded.
        noExtensions: true,
        appendSystemPrompt: [
          setup.agent.systemInstructions,
          setup.settings.additionalInstructions,
        ].filter(Boolean),
        extensionFactories: [
          { name: "simulation", factory: simulatedAgent },
          {
            name: "atelier",
            factory: createPiFilter({
              shutDown: () => send({ type: "shut-down" }),
              noShell: "Shell commands are off in the simulation.",
              off: {
                export: "The simulation does not write files.",
              },
              onInterface: (next) => {
                tui = next;
                // Pi would open links on this machine. The browser does it instead.
                Reflect.set(next, "openUrl", undefined);
              },
            }),
          },
        ],
      },
    });
    const created = await createAgentSessionFromServices({
      services,
      sessionManager,
      ...(sessionStartEvent ? { sessionStartEvent } : {}),
      model: faux.getModel(setup.settings.model) ?? faux.getModel(),
      thinkingLevel: setup.settings.thinking,
      noTools: "builtin",
    });
    return { ...created, services, diagnostics: services.diagnostics };
  },
  {
    cwd: setup.cwd,
    agentDir,
    sessionManager: SessionManager.create(
      setup.cwd,
      join(setup.home, "sessions"),
    ),
  },
);
const pi = new InteractiveMode(runtime, {
  terminal,
  // The console is always dark.
  initialThemeSetting: "dark",
});
await pi.init();
void pi.run();

async function runTask(prompt: string, steps: readonly Step[]): Promise<void> {
  // Someone was faster and typed a message. The server hears about it and routes the task again.
  if (mode !== "idle") return;
  mode = "task";
  taskPrompt = prompt;
  todo = [...steps];
  try {
    if (runtime.session.messages.length > 0) {
      await runtime.session.prompt("/clear");
    }
    await runtime.session.prompt(prompt);
  } catch (error) {
    if (mode !== "task") return;
    finish({
      kind: "result",
      status: "failed",
      text: error instanceof Error ? error.message : String(error),
    });
  }
}

process.on("message", (message: ToInstance) => {
  switch (message.type) {
    case "task":
      void runTask(message.prompt, message.steps);
      return;
    case "stop":
      void runtime.session.abort();
      return;
    case "clear":
      if (mode === "idle") void runtime.session.prompt("/clear");
      return;
    case "reload":
      if (mode === "idle") void runtime.session.prompt(`/${RELOAD_COMMAND}`);
      return;
    case "scout-answer":
      scoutAnswered?.(message.text);
      return;
    case "show":
      visible = true;
      size = { cols: message.cols, rows: message.rows };
      // Pi turned them on before this terminal was there. Without them, it cannot scroll.
      write([...modes].map((mode) => `\x1b[?${mode}h`).join(""));
      write("\x1b[2J\x1b[H\x1b[3J");
      tui?.requestRender(true);
      return;
    case "resize":
      size = { cols: message.cols, rows: message.rows };
      onResize();
      return;
    case "hide":
      visible = false;
      return;
    case "input":
      onInput(message.data);
  }
});
send({ type: "ready" });

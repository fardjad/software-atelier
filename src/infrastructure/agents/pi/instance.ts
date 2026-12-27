/**
 * The process of one instance. It runs Pi with its own interface, which draws into a browser, and
 * works on what the controller gives it. Everything that needs the workspace or a key is asked
 * from the controller.
 */
import { join } from "node:path";
import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  type ExtensionAPI,
  InteractiveMode,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import { endCommands, MARK_VARIABLE } from "../commands.ts";
import { getErrorMessage } from "../errors.ts";
import { TASK_INSTRUCTIONS } from "../instructions.ts";
import type { Entry } from "../model.ts";
import {
  explainModelError,
  modelErrorKind,
  statusIn,
} from "../model-errors.ts";
import { createPeer } from "../peer.ts";
import type { FromInstance, InstanceStart, ToInstance } from "../protocol.ts";
import { createBrowserTerminal } from "./browser-terminal.ts";
import { offerModels, PROVIDER, removeOtherProviders } from "./models.ts";
import { createPiFilter, RELOAD_COMMAND } from "./pi-filter.ts";
import {
  addAtelierTools,
  atelierToolNames,
  describeInput,
  FINISH_TOOL,
} from "./tools.ts";

const RESUME = "Continue with your tasks.";
const mark = process.env[MARK_VARIABLE] ?? "";

const early: [keyof ToInstance, unknown][] = [];
let onTold = (name: keyof ToInstance, data: unknown) => {
  early.push([name, data]);
};
const controller = createPeer({
  send: (message) => process.send?.(message),
  hear: (name, data) => onTold(name as keyof ToInstance, data),
});
process.on("message", (message) => controller.receive(message));
// The controller is gone. Pi has to end in its own way, because its commands would go on.
process.on("disconnect", () => {
  void endCommands(mark, [process.pid]);
  setTimeout(() => process.exit(1), 3_000);
  process.kill(process.pid, "SIGTERM");
});
const tell = <K extends keyof FromInstance>(name: K, data: FromInstance[K]) =>
  controller.tell(name, data);

const setup = (await controller.call("setup")) as InstanceStart;

// --- Access to the models ---

let key = "";
let noAccess = false;
const getKey = async () => {
  try {
    const access = (await controller.call("key")) as {
      readonly address: string;
      readonly key: string;
    };
    key = access.key;
    noAccess = false;
    return access;
  } catch (error) {
    noAccess = true;
    throw error;
  }
};
/** Services can repeat the key in an error. */
const withoutKey = (text: string) => (key ? text.replaceAll(key, "…") : text);

// --- Standing still ---

let claimUntil = Number.POSITIVE_INFINITY;
let frozen = false;
const mayAct = async (signal: AbortSignal | undefined) => {
  while ((frozen || Date.now() > claimUntil) && !signal?.aborted) {
    await Bun.sleep(50);
  }
};

// --- Work ---

/** `starting` lasts until Pi has the prompt. */
let mode: "idle" | "starting" | "working" = "idle";
let interrupted = false;
const isIdle = () => mode === "idle";

const settle = async (result: FromInstance["settled"]) => {
  mode = "idle";
  // What runs in the background could still change files.
  await endCommands(mark, [process.pid]);
  tell("settled", result);
};

/** The inputs of the tools that run now. */
const inputs = new Map<string, unknown>();
const MAX_RECORDED = 20_000;

const outputOf = (result: unknown): string => {
  const { content, details } = (result ?? {}) as {
    readonly content?: readonly { readonly text?: string }[];
    readonly details?: { readonly diff?: unknown };
  };
  return typeof details?.diff === "string"
    ? details.diff
    : (content ?? []).map((c) => c.text ?? "").join("");
};

/** Saves something for the record of the task, without keys and endless output. */
const record = (entry: Entry) => {
  const clean = Object.fromEntries(
    Object.entries(entry).map(([name, value]) => {
      if (typeof value !== "string") return [name, value];
      const text = withoutKey(value);
      return [
        name,
        text.length > MAX_RECORDED
          ? `${text.slice(0, MAX_RECORDED)}\n(${text.length - MAX_RECORDED} more characters)`
          : text,
      ];
    }),
  );
  tell("entry", clean as Entry);
};

function reporting(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    // An animation would make a screen reader repeat it all the time.
    if (ctx.mode === "tui") ctx.ui.setWorkingIndicator({ frames: ["●"] });
  });
  pi.on("tool_call", async (_event, ctx) => {
    await mayAct(ctx.signal);
  });
  pi.on("tool_execution_start", ({ toolName, args }) => {
    tell("action", {
      text: withoutKey(`${toolName} ${describeInput(args)}`.trim()),
    });
  });
  pi.on("tool_execution_start", ({ toolCallId, args }) => {
    inputs.set(toolCallId, args);
  });
  pi.on("tool_execution_end", ({ toolCallId, toolName, result }) => {
    const input = inputs.get(toolCallId);
    inputs.delete(toolCallId);
    // The controller records results itself, also those that no agent sent.
    if (toolName === FINISH_TOOL) return;
    const label = tools.find((t) => t.name === toolName)?.label;
    record({
      kind: "tool",
      name: label ?? toolName,
      input: describeInput(input),
      output: outputOf(result),
    });
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    for (const part of message.content) {
      if (part.type === "text" && part.text.trim()) {
        record({ kind: "text", text: part.text.trim() });
      }
    }
  });
  pi.on("agent_settled", async ({ aborted }) => {
    if (mode !== "working") return;
    const last = runtime.session.messages.findLast(
      (m) => m.role === "assistant",
    );
    const text =
      last?.role === "assistant"
        ? last.content
            .map((c) => (c.type === "text" ? c.text : ""))
            .join("")
            .trim()
        : "";
    const failed =
      last?.role === "assistant" && last.stopReason === "error"
        ? (last.errorMessage ?? "Unknown error")
        : undefined;
    await settle({
      aborted: aborted || interrupted,
      text: withoutKey(text),
      ...(failed === undefined ? {} : explain(failed)),
    });
  });
}

function explain(message: string): Partial<FromInstance["settled"]> {
  if (noAccess) return { noAccess: true };
  const kind = modelErrorKind(statusIn(message), message);
  const model = runtime.session.model?.id ?? setup.settings.model;
  return {
    error: withoutKey(explainModelError(kind, model, message)),
    ...(kind === "key" ? { rejectedKey: key } : {}),
  };
}

/** Starts a turn. The end arrives as `agent_settled`, unless it never started. */
const run = async (start: () => Promise<void>) => {
  mode = "starting";
  interrupted = false;
  try {
    await start();
  } catch (error) {
    if (isIdle()) return;
    await settle({
      aborted: interrupted,
      text: "",
      error: withoutKey(getErrorMessage(error)),
    });
  }
};
const prompt = async (text: string) => {
  if (interrupted) {
    await settle({ aborted: true, text: "" });
    return;
  }
  mode = "working";
  await runtime.session.prompt(text, { expandPromptTemplates: false });
};

// --- Pi ---

const { terminal, handle } = createBrowserTerminal((text) =>
  tell("draw", { text }),
);
let tui: TUI | undefined;
const { settings, agent, tools } = setup;
const agentDir = join(setup.home, "pi");
const modelRuntime = await ModelRuntime.create({
  authPath: join(agentDir, "auth.json"),
  modelsPath: null,
  modelsStorePath: join(agentDir, "models-store.json"),
});
removeOtherProviders(modelRuntime);
const offer = (models: InstanceStart["models"]) =>
  offerModels(modelRuntime, models, settings.model, getKey);
offer(setup.models);

const settingsManager = SettingsManager.inMemory({
  quietStartup: true,
  doubleEscapeAction: "none",
  // One line for each step of the wheel is slow, and browsers move about three.
  fullscreenWheelScrollLines: 3,
  terminal: { hyperlinks: true },
  ...(setup.retryDelayMs ? { retry: { baseDelayMs: setup.retryDelayMs } } : {}),
});
const runtime = await createAgentSessionRuntime(
  async ({ cwd, sessionManager, sessionStartEvent }) => {
    const services = await createAgentSessionServices({
      cwd,
      agentDir,
      modelRuntime,
      settingsManager,
      resourceLoaderOptions: {
        // Extensions of the project would run right away. The two below are still loaded.
        noExtensions: true,
        appendSystemPrompt: [
          TASK_INSTRUCTIONS,
          agent.systemInstructions,
          settings.additionalInstructions,
        ].filter(Boolean),
        extensionFactories: [
          {
            name: "atelier-work",
            factory: (pi) => {
              addAtelierTools(pi, tools, (name, input) =>
                controller.call(name, input),
              );
              reporting(pi);
            },
          },
          {
            name: "atelier",
            factory: createPiFilter({
              shutDown: () => tell("shutDown", null),
              ...(settings.shell
                ? {}
                : { noShell: "Shell commands are off for this agent." }),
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
    const model = modelRuntime.getModel(PROVIDER, settings.model);
    const created = await createAgentSessionFromServices({
      services,
      sessionManager,
      ...(sessionStartEvent ? { sessionStartEvent } : {}),
      ...(model ? { model } : {}),
      thinkingLevel: settings.thinking,
      tools: [
        "read",
        "edit",
        "write",
        ...(settings.shell ? ["bash"] : ["grep", "find", "ls"]),
        ...atelierToolNames(tools),
      ],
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

onTold = (name, data) => {
  switch (name) {
    case "task": {
      const { prompt: text, fresh } = data as ToInstance["task"];
      void run(async () => {
        if (fresh && runtime.session.messages.length > 0) {
          await runtime.session.prompt("/clear");
        }
        await prompt(text);
      });
      return;
    }
    case "remind":
      void run(() => prompt((data as ToInstance["remind"]).text));
      return;
    case "resume":
      void run(() => prompt(RESUME));
      return;
    case "interrupt":
      if (mode === "idle") {
        void settle({ aborted: true, text: "" });
        return;
      }
      interrupted = true;
      if (mode === "working") void runtime.session.abort();
      return;
    case "reload":
      if (isIdle()) void runtime.session.prompt(`/${RELOAD_COMMAND}`);
      return;
    case "claim":
      claimUntil = (data as ToInstance["claim"]).until;
      return;
    case "freeze":
      frozen = (data as ToInstance["freeze"]).frozen;
      return;
    case "models":
      offer(data as ToInstance["models"]);
      return;
    case "console":
      handle(data as ToInstance["console"], () => tui?.requestRender(true));
  }
};
for (const [name, data] of early) onTold(name, data);
tell("ready", null);

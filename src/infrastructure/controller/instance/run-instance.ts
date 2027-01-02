/**
 * One instance. It runs Pi with its own interface, which draws into a browser, and works on what the
 * controller gives it. Everything that needs the workspace or a key is asked from the controller.
 * Only `instance/` loads the SDK of Pi, and it imports nothing of the controller.
 */
import { join } from "node:path";
import {
  InMemoryCredentialStore,
  InMemoryModelsStore,
  type Usage,
} from "@earendil-works/pi-ai";
import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionFactory,
  type InlineExtension,
  InteractiveMode,
  type LoadSkillsResult,
  type McpExtensionOptions,
  type McpTransportFactory,
  ModelRuntime,
  type PromptOptions,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";
import type { UserRequest } from "../../../model/index.ts";
import { DEFAULT_MAX_CONTEXT_TOKENS } from "../../../model/index.ts";
import type { Disk } from "../../adapters/persistence/disk.ts";
import type { Entry } from "../../protocol/agents.ts";
import type {
  AnswerCall,
  AskCall,
  AskResult,
  FromInstance,
  InstanceMessage,
  InstanceStart,
  Kept,
  MayAsk,
  McpTokenCall,
  PlaceAnswer,
  PlaceCall,
  ToInstance,
} from "../../protocol/controller.ts";
import { getErrorMessage } from "../../shared/errors.ts";
import { allowedServers, readServers } from "../../shared/mcp-servers.ts";
import {
  explainModelError,
  modelErrorKind,
  statusIn,
} from "../../shared/model-errors.ts";
import { createPeer } from "../../shared/peer.ts";
import { listExtensions } from "../../shared/pi-extensions.ts";
import type { Timers } from "../../shared/timers.ts";
import { createBrowserTerminal } from "./browser-terminal.ts";
import { outputLimits } from "./excerpt.ts";
import { TASK_INSTRUCTIONS } from "./instructions.ts";
import { explainMissingTools } from "./missing-tools.ts";
import { offerModels, PROVIDER, removeOtherProviders } from "./models.ts";
import { createShortOutputs } from "./outputs.ts";
import { CLEAR_COMMAND, createPiFilter, RELOAD_COMMAND } from "./pi-filter.ts";
import { protectFiles } from "./secrets.ts";
import {
  addAtelierTools,
  describeInput,
  isRecordedElsewhere,
} from "./tools.ts";

const RESUME = "Continue with your tasks.";

/** What an instance has from the process that it runs in. */
export interface InstanceHost {
  readonly send: (message: unknown) => void;
  readonly onMessage: (receive: (message: unknown) => void) => void;
  /** Ends what its shell started, also in the background. */
  readonly endCommands: () => Promise<void>;
  /** Tells the commands of its shell which tasks they are for. */
  readonly setTasks: (taskIds: readonly string[]) => void;
  readonly timers: Timers;
  readonly disk: Disk;
  /** What Pi has instead of its own, which uses the files and the shell of this machine. */
  readonly pi?: {
    /** Adds tools that replace those of Pi with the same names, such as `read`. */
    readonly tools: ExtensionFactory;
    readonly sessions?: SessionManager;
    /** Asked again for each reload. */
    readonly skills?: () => LoadSkillsResult;
    /** Stands for the extensions in these files. */
    readonly extensions?: (paths: readonly string[]) => InlineExtension[];
  };
  /** The variables that its MCP servers get. */
  readonly serverEnvironment: Readonly<Record<string, string>>;
  /** The system of this machine, for a text about a program that is missing. */
  readonly system: () => string;
  /** How it connects to them, instead of the way of Pi. */
  readonly createTransport?: McpTransportFactory;
}

/** Runs until `stop`, or until its process ends. */
export async function runInstance(
  host: InstanceHost,
): Promise<{ readonly stop: () => Promise<void> }> {
  const { timers, disk } = host;
  const early: [keyof ToInstance, unknown][] = [];
  let onTold = (name: keyof ToInstance, data: unknown) => {
    early.push([name, data]);
  };
  const controller = createPeer({
    send: host.send,
    hear: (name, data) => onTold(name as keyof ToInstance, data),
  });
  host.onMessage(controller.receive);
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
      await timers.sleep(50);
    }
  };

  // --- Work ---

  /** `asking` lasts until the controller accepts a message, and `starting` until Pi has the prompt. */
  let mode: "idle" | "asking" | "starting" | "working" = "idle";
  let interrupted = false;
  const isIdle = () => mode === "idle";

  /** Whether the next message of the user in the context is a prompt from here. */
  let ownPrompt = false;
  /** What the user typed while the agent worked, and what it has not seen yet. */
  let queued: string[] = [];
  /** Done when the controller knows about the last message that the agent has seen. */
  let told: Promise<unknown> = Promise.resolve();

  const sayMessage = (message: InstanceMessage) =>
    controller.call("message", message);

  /** Done when the last turn is over. */
  let settling: Promise<void> = Promise.resolve();
  const settle = (result: FromInstance["settled"]) => {
    settling = endTurn(result);
    return settling;
  };

  const endTurn = async (result: FromInstance["settled"]) => {
    // It can be a new task, and that needs a result as well.
    await told.catch(() => {});
    ownPrompt = false;
    queued = [];
    mode = "idle";
    // What runs in the background could still change files.
    await host.endCommands();
    if (commits.size > 0) {
      commits.clear();
      await controller.call("commit", { take: false }).catch(() => {});
    }
    tell("settled", result);
  };

  // --- Project files ---

  const STOPPED = { block: true, reason: "Stopped by the user" } as const;

  /** Waits until no other task changes project files. */
  const takeFiles = async (
    call: PlaceCall,
    signal: AbortSignal | undefined,
  ) => {
    while (!signal?.aborted) {
      const { wait, note } = (await controller.call(
        "place",
        call,
      )) as PlaceAnswer;
      if (!wait) return { note };
      tell("action", { text: `Waits. ${wait}` });
      await timers.sleep(500);
    }
    return { stopped: true };
  };

  /** The commands that use the index of Git now. Only one instance does that at a time. */
  const commits = new Set<string>();
  const isCommit = (command: string) =>
    /\bgit\b[^|;&\n]*\s(?:add|commit|rm|mv|stage)\b/.test(command);

  // --- Requests ---

  const OWN_ANSWER = "Something else…";
  let onAnswered: ((text: string) => void) | undefined;

  /** Asks here and on the page of the record. Whichever answer comes first counts. */
  const ask = async (
    input: AskCall,
    ctx: ExtensionContext,
    signal: AbortSignal | undefined,
  ): Promise<string> => {
    const {
      id,
      collection,
      request,
      more = [],
      answer,
    } = (await controller.call("ask", input)) as AskResult;
    const result = (text: string) =>
      `The user answered ${[id, ...more.map((m) => m.id)].map((i) => `record:${collection}:${i}`).join(", ")}:\n${text}`;
    if (answer) return result(answer);
    const closed = new AbortController();
    try {
      const answered = new Promise<string>((resolve, reject) => {
        onAnswered = resolve;
        const stop = () => reject(new Error("The user stopped this."));
        // This can have happened while the question was being saved.
        if (signal?.aborted) stop();
        signal?.addEventListener("abort", stop);
      });
      const askAll = async () => {
        for (const one of [{ id, request }, ...more]) {
          if (closed.signal.aborted) return;
          // One can have an answer from the page already. The others still count.
          await askHere(
            one.id,
            collection,
            one.request,
            ctx,
            closed.signal,
          ).catch((error) => {
            if (!closed.signal.aborted) {
              ctx.ui.notify(withoutKey(getErrorMessage(error)), "warning");
            }
          });
        }
      };
      void askAll();
      return result(await answered);
    } finally {
      onAnswered = undefined;
      closed.abort();
    }
  };

  // --- Cost ---

  let onGoOn: (() => void) | undefined;

  const tellUsage = (model: string, usage: Usage, failed = false) => {
    const { input, output, cacheRead, cacheWrite, cost } = usage;
    const tokens = input + cacheRead + cacheWrite + output;
    // Pi assumes that a model without a price costs nothing.
    const isKnown =
      cost.totalFromProvider === true ||
      tokens === 0 ||
      models?.some((m) => m.id === model && m.price !== null);
    tell("usage", {
      at: new Date().toISOString(),
      model,
      input: input + cacheRead + cacheWrite,
      cached: cacheRead,
      cacheWrite,
      output,
      cost: isKnown ? cost.total : null,
      ...(cost.totalFromProvider ? { reported: true as const } : {}),
      ...(failed ? { failed: true as const } : {}),
    });
  };

  /** Stands still before a request if the tasks cost too much already, and asks what to do. */
  const underLimit = async (ctx: ExtensionContext) => {
    for (;;) {
      const { over } = (await controller.call("mayAsk")) as MayAsk;
      if (!over || ctx.signal?.aborted) return;
      const closed = new AbortController();
      try {
        const goOn = new Promise<void>((resolve) => {
          onGoOn = resolve;
          ctx.signal?.addEventListener("abort", () => resolve());
        });
        askForMore(over, ctx, closed.signal).catch(() => {});
        await goOn;
      } finally {
        onGoOn = undefined;
        closed.abort();
      }
    }
  };

  const askForMore = async (
    { limit, spent }: NonNullable<MayAsk["over"]>,
    ctx: ExtensionContext,
    signal: AbortSignal,
  ): Promise<void> => {
    const dollars = (n: number) => `$${n.toFixed(2)}`;
    const heading = `This cost ${dollars(spent)}, and the limit is ${dollars(limit)}. May it cost more?`;
    // The last request can have gone far over the limit.
    const more = Math.max(limit, spent) * 2;
    const twice = `Up to ${dollars(more)}`;
    const other = "Another amount…";
    while (!signal.aborted) {
      const chosen = await ctx.ui.select(heading, [twice, other, "Stop"], {
        signal,
      });
      if (signal.aborted) return;
      if (chosen !== twice && chosen !== other) break;
      const amount =
        chosen === twice
          ? more
          : Number(
              (await ctx.ui.input("How many dollars in total?", "", { signal }))
                ?.replace(",", ".")
                .replace("$", ""),
            );
      try {
        if (amount) await controller.call("raise", { limit: amount });
      } catch (error) {
        ctx.ui.notify(getErrorMessage(error), "warning");
      }
    }
    if (!signal.aborted) void runtime.session.abort();
  };

  /** Esc stops the task, as it does everywhere else. */
  const askHere = async (
    id: string,
    collection: string,
    { title, text, options }: UserRequest,
    ctx: ExtensionContext,
    signal: AbortSignal,
  ): Promise<void> => {
    const heading = `${title}\n\n${text}`;
    const labels = options.map(
      (o, i) =>
        `${i + 1}. ${o.label}${o.recommended ? " (recommended)" : ""}${o.description ? `: ${o.description}` : ""}`,
    );
    while (!signal.aborted) {
      const chosen =
        labels.length > 0
          ? await ctx.ui.select(heading, [...labels, OWN_ANSWER], { signal })
          : OWN_ANSWER;
      if (signal.aborted) return;
      if (chosen === undefined) break;
      if (chosen !== OWN_ANSWER) {
        await controller.call("answer", {
          collection,
          id,
          selected: [labels.indexOf(chosen)],
          text: "",
        } satisfies AnswerCall);
        return;
      }
      const own = await ctx.ui.input(heading, "Your answer", { signal });
      if (signal.aborted) return;
      if (own?.trim()) {
        await controller.call("answer", {
          collection,
          id,
          selected: [],
          text: own.trim(),
        } satisfies AnswerCall);
        return;
      }
      // Esc leads back to the options.
      if (own === undefined && labels.length === 0) break;
    }
    if (!signal.aborted) void runtime.session.abort();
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
    pi.on("session_start", ({ reason }, ctx) => {
      if (reason === "new" && isIdle()) tell("context", { tokens: 0 });
      // An animation would make a screen reader repeat it all the time.
      if (ctx.mode === "tui") ctx.ui.setWorkingIndicator({ frames: ["●"] });
    });
    pi.on("input", async ({ text, images, source, streamingBehavior }, ctx) => {
      if (source !== "interactive") return undefined;
      if (streamingBehavior) {
        queued.push(text);
        return undefined;
      }
      const handled = { action: "handled" } as const;
      const refuse = (why: string) => {
        ctx.ui.setEditorText(text);
        ctx.ui.notify(why, "warning");
        return handled;
      };
      // The answer is complete, but its commands may still be ending.
      await settling;
      if (!isIdle()) {
        return refuse("A task just started here. Send it again in a moment.");
      }
      mode = "asking";
      try {
        await sayMessage({ text, idle: true });
      } catch (error) {
        // A task can have arrived in the meantime.
        if (mode === "asking") mode = "idle";
        return refuse(getErrorMessage(error));
      }
      // Pi first has to be done with this input.
      setTimeout(() => {
        void run(() =>
          prompt(text, {
            expandPromptTemplates: true,
            ...(images ? { images } : {}),
          }),
        );
      });
      return handled;
    });
    pi.on("message_start", ({ message }, ctx) => {
      if (message.role !== "user") return;
      if (ownPrompt) {
        ownPrompt = false;
        return;
      }
      const text =
        typeof message.content === "string"
          ? message.content
          : message.content
              .map((c) => (c.type === "text" ? c.text : ""))
              .join("");
      // A skill or a template replaced what was typed.
      const typed = queued.includes(text) ? text : (queued[0] ?? text);
      queued = queued.filter((_, i) => i !== queued.indexOf(typed));
      told = sayMessage({ text: typed });
      told.catch((error) => {
        ctx.ui.setEditorText(typed);
        ctx.ui.notify(getErrorMessage(error), "warning");
        void runtime.session.abort();
      });
    });
    pi.on("tool_call", async ({ toolName, toolCallId, input }, ctx) => {
      await told;
      await mayAct(ctx.signal);
      if (toolName === "bash" || toolName === "powershell") {
        const reason = (await controller.call("shell", null)) as string | null;
        if (reason) return { block: true, reason };
      }
      const { command } = input as { readonly command?: unknown };
      if (toolName === "bash" && isCommit(String(command ?? ""))) {
        while (!(await controller.call("commit", { take: true }))) {
          if (ctx.signal?.aborted) return STOPPED;
          tell("action", { text: "Waits for the commit of another agent" });
          await timers.sleep(200);
        }
        commits.add(toolCallId);
        return undefined;
      }
      if (toolName !== "edit" && toolName !== "write") return undefined;
      // Only one task may change project files at a time.
      const { note, stopped } = await takeFiles({}, ctx.signal);
      if (stopped) return STOPPED;
      return note
        ? {
            block: true,
            reason: `Nothing was changed yet. ${note}\n\nThen make your change again.`,
          }
        : undefined;
    });
    pi.on("tool_execution_end", async ({ toolCallId }) => {
      // Several commands of one answer share the turn.
      if (!commits.delete(toolCallId) || commits.size > 0) return;
      await controller.call("commit", { take: false });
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
      if (isRecordedElsewhere(toolName)) return;
      const label = tools.find((t) => t.name === toolName)?.label;
      record({
        kind: "tool",
        name: label ?? toolName,
        input: describeInput(input),
        output: outputOf(result),
      });
    });
    pi.on("context", async (_event, ctx) => {
      // Without this, a refused message would still reach the model.
      await told.catch(() => {});
      await underLimit(ctx);
    });
    // A summary of the context is a request as well.
    pi.on("session_compact", ({ compactionEntry }) => {
      const model = runtime.session.model?.id;
      if (compactionEntry.usage && model)
        tellUsage(model, compactionEntry.usage);
    });
    pi.on("message_end", ({ message }) => {
      if (message.role !== "assistant") return;
      tellUsage(message.model, message.usage, message.stopReason === "error");
      for (const part of message.content) {
        if (part.type === "text" && part.text.trim()) {
          record({ kind: "text", text: part.text.trim() });
        }
      }
    });
    pi.on("agent_settled", async ({ aborted }) => {
      if (mode !== "working") return;
      const usage = runtime.session.getContextUsage();
      const tokens =
        typeof usage?.tokens === "number" &&
        Number.isFinite(usage.tokens) &&
        usage.tokens >= 0
          ? usage.tokens
          : null;
      tell("context", { tokens });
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

  /** Where the skills are that Pi found, also those that are off for this agent. */
  let skillDirs: readonly string[] = [];

  /** Done when nothing loads its skills and servers again. */
  let loading: Promise<unknown> = Promise.resolve();

  /** Starts a turn. The end arrives as `agent_settled`, unless it never started. */
  const run = async (start: () => Promise<void>) => {
    mode = "starting";
    interrupted = false;
    try {
      await loading;
      await start();
    } catch (error) {
      if (isIdle()) return;
      tell("context", { tokens: null });
      await settle({
        aborted: interrupted,
        text: "",
        error: withoutKey(getErrorMessage(error)),
      });
    }
  };
  const prompt = async (
    text: string,
    options: PromptOptions = { expandPromptTemplates: false },
  ) => {
    if (interrupted) {
      tell("context", { tokens: null });
      await settle({ aborted: true, text: "" });
      return;
    }
    mode = "working";
    ownPrompt = true;
    await runtime.session.prompt(text, { ...options, source: "extension" });
  };

  // --- Logins to MCP servers ---

  /** Counts how often the login of a server changed, so that Pi connects again. */
  const loginChanges = new Map<string, number>();
  const onlyInBrowser = () => {
    throw new Error(
      "Sign in and out in the browser, under Agents, Connections",
    );
  };
  /** The controller holds the logins of all agents. This one only gets the current token. */
  const sharedLogins = {
    forServer: (name: string, url: string) => {
      let last: string | undefined;
      const ask = (refused?: string) =>
        controller.call("mcpToken", {
          name,
          url,
          ...(refused ? { refused } : {}),
        } satisfies McpTokenCall) as Promise<string | null>;
      return {
        load: async () => {
          const token = await ask();
          last = token ?? undefined;
          return token
            ? {
                serverUrl: url,
                tokens: { access_token: token, token_type: "Bearer" },
              }
            : undefined;
        },
        save: onlyInBrowser,
        // Pi calls this when the server refused the token that it had.
        withRefreshLock: async <T>(use: () => Promise<T>) => {
          if (last) await ask(last);
          return use();
        },
      };
    },
    tokens: (name: string) => loginChanges.get(name),
    remove: onlyInBrowser,
  } as unknown as NonNullable<McpExtensionOptions["credentials"]>;

  // --- Pi ---

  const { terminal, handle } = createBrowserTerminal((text) =>
    tell("draw", { text }),
  );
  let tui: TUI | undefined;
  let { models } = setup;
  const { role, tools } = setup;
  let { settings, trusted } = setup;
  const agentDir = join(setup.home, "pi");
  const modelRuntime = await ModelRuntime.create({
    // The controller has the key and the list of models, so there is nothing to save.
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    modelsStore: new InMemoryModelsStore(),
  });
  removeOtherProviders(modelRuntime);
  const offer = (models: InstanceStart["models"]) =>
    offerModels(modelRuntime, models, settings.model, getKey);
  offer(models);

  /**
   * Computes Pi's compaction reserve tokens so effective context stays within
   * `min(maxContextTokens, modelWindow - nativePiReserve)`.
   */
  const compactionReserveFor = (
    maxContextTokens: number | null,
    contextWindow: number | undefined,
    nativeReserve: number,
  ): number => {
    const limit = maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS;
    return Math.max(nativeReserve, (contextWindow ?? 0) - limit);
  };

  /** One that is sent by others must never wait for the project files that they have. */
  const mayEdit = !role.answersAgents;
  const excluded = [
    // Scripts of codemode could call them although the model does not see them.
    ...(settings.shell ? [] : ["bash", "powershell"]),
    ...(mayEdit ? [] : ["edit", "write"]),
  ];
  /** Pi takes this list when it starts, so only a new process can change it. */
  const extensionPaths = listExtensions(setup.piDir, disk)
    .filter((e) => settings.extensionsOn.includes(e.name))
    .flatMap((e) => e.paths);
  const settingsManager = SettingsManager.inMemory({
    quietStartup: true,
    defaultTools: [
      "read",
      ...(mayEdit ? ["edit", "write"] : []),
      ...(settings.shell ? ["bash"] : ["grep", "find", "ls"]),
    ],
    doubleEscapeAction: "none",
    // One line for each step of the wheel is slow, and browsers move about three.
    fullscreenWheelScrollLines: 3,
    terminal: { hyperlinks: true },
    ...(setup.retryDelayMs
      ? { retry: { baseDelayMs: setup.retryDelayMs } }
      : {}),
  });
  const reservedByPi =
    settingsManager.getCompactionReserveTokens.bind(settingsManager);
  // Pi asks for how much of the context has to stay free.
  settingsManager.getCompactionReserveTokens = (model) =>
    compactionReserveFor(
      settings.maxContextTokens,
      (model as { contextWindow?: number } | undefined)?.contextWindow,
      reservedByPi(model),
    );
  settingsManager.setProjectTrusted(trusted);
  const runtime = await createAgentSessionRuntime(
    async ({ cwd, sessionManager, sessionStartEvent }) => {
      const services = await createAgentSessionServices({
        cwd,
        agentDir,
        modelRuntime,
        settingsManager,
        resourceLoaderOptions: {
          // Only what the user turned on runs. Those of the project would run without that.
          noExtensions: true,
          ...(host.pi?.extensions
            ? {}
            : { additionalExtensionPaths: extensionPaths }),
          extensionsOverride: (loaded) => {
            tell("extensions", {
              problems: loaded.errors.map(({ path, error }) =>
                withoutKey(`${path}: ${error}`),
              ),
            });
            // With a second command of these names, Pi would rename both, and Atelier needs them.
            for (const { path, commands } of loaded.extensions) {
              if (path.startsWith("<inline:")) continue;
              commands.delete(CLEAR_COMMAND);
              commands.delete(RELOAD_COMMAND);
            }
            return loaded;
          },
          additionalSkillPaths: [join(setup.piDir, "skills")].filter((folder) =>
            disk.isFolder(folder),
          ),
          skillsOverride: (found) => {
            const { skills, diagnostics } = host.pi?.skills?.() ?? found;
            skillDirs = skills.map((s) => s.baseDir);
            tell("skills", {
              names: skills.map((s) => s.name),
              problems: diagnostics.map(({ message, path }) =>
                path ? `${path}: ${message}` : message,
              ),
            });
            return {
              skills: skills.filter(
                (s) => !settings.skillsOff.includes(s.name),
              ),
              diagnostics,
            };
          },
          // A function, because a reload can bring new instructions.
          appendSystemPromptOverride: () =>
            [
              TASK_INSTRUCTIONS,
              role.systemInstructions,
              settings.additionalInstructions,
            ].filter(Boolean),
          extensionFactories: [
            ...(host.pi?.extensions?.(extensionPaths) ?? []),
            ...(host.pi ? [host.pi.tools] : []),
            createCodemodeExtension(),
            createToolSearchExtension(),
            createMcpExtension({
              logPath: join(agentDir, "mcp.log"),
              loadConfig: () =>
                allowedServers(
                  readServers(setup.piDir, setup.cwd, trusted, disk),
                  settings.mcpTools,
                  host.serverEnvironment,
                ),
              credentials: sharedLogins,
              ...(host.createTransport
                ? { createTransport: host.createTransport }
                : {}),
              // What a console changes there would only apply to this instance.
              updateConfig: () => {
                throw new Error(
                  "Choose the tools in the settings of the agent",
                );
              },
              openUrl: () => {},
            }),
            protectFiles(
              {
                privateDirs: setup.privateDirs,
                workspaceDir: setup.workspaceDir,
              },
              disk,
            ),
            {
              name: "atelier-missing-tools",
              factory: explainMissingTools(host.system),
            },
            {
              name: "atelier-work",
              factory: (pi) => {
                addAtelierTools(
                  pi,
                  tools,
                  setup.helpers,
                  setup.resultFields,
                  (name, input) => controller.call(name, input),
                  ask,
                  async (signal) => {
                    const files = await takeFiles({ checks: true }, signal);
                    if (files.stopped) throw new Error(STOPPED.reason);
                    return files.note;
                  },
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
            // Last, so that it works on what the other extensions left. Pi's spill files move into
            // the task folder for cleanup even when the role reads full outputs.
            {
              name: "atelier-outputs",
              factory: createShortOutputs({
                disk,
                keep: async (save) =>
                  (await controller.call("keep", { save })) as Kept,
                skillDirs: () => skillDirs,
                limits: () => outputLimits(settings),
                shorten: !role.answersAgents,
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
        ...(excluded.length > 0 ? { excludeTools: excluded } : {}),
      });
      return { ...created, services, diagnostics: services.diagnostics };
    },
    {
      cwd: setup.cwd,
      agentDir,
      sessionManager:
        host.pi?.sessions ??
        SessionManager.create(setup.cwd, join(setup.home, "sessions")),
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
      case "clear":
        loading = loading.then(async () => {
          if (isIdle()) await runtime.session.prompt("/clear");
        });
        return;
      case "remind":
        void run(() => prompt((data as ToInstance["remind"]).text));
        return;
      case "resume":
        void run(() => prompt(RESUME));
        return;
      case "goOn":
        onGoOn?.();
        return;
      case "answered":
        onAnswered?.((data as ToInstance["answered"]).text);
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
        ({ settings, trusted } = data as ToInstance["reload"]);
        settingsManager.setProjectTrusted(trusted);
        offer(models);
        loading = loading
          .then(async () => {
            const model = modelRuntime.getModel(PROVIDER, settings.model);
            if (model) await runtime.session.setModel(model);
            runtime.session.setThinkingLevel(settings.thinking);
          })
          .then(() => runtime.session.prompt(`/${RELOAD_COMMAND}`))
          .catch((error) =>
            tell("entry", { kind: "note", text: getErrorMessage(error) }),
          );
        return;
      case "login": {
        const { name } = data as ToInstance["login"];
        loginChanges.set(name, (loginChanges.get(name) ?? 0) + 1);
        return;
      }
      case "claim": {
        const { until, taskIds } = data as ToInstance["claim"];
        claimUntil = until;
        host.setTasks(taskIds);
        return;
      }
      case "freeze":
        frozen = (data as ToInstance["freeze"]).frozen;
        return;
      case "models":
        models = data as ToInstance["models"];
        offer(models);
        return;
      case "console":
        handle(data as ToInstance["console"], () => tui?.requestRender(true));
    }
  };
  for (const [name, data] of early) onTold(name, data);
  tell("ready", null);
  return {
    stop: async () => {
      // Pi would wait for what the controller does not answer any more.
      controller.close();
      pi.stop();
      await runtime.dispose();
    },
  };
}

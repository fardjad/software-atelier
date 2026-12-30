/**
 * Reads the command line, creates the adapters, and starts the program. It imports a program only
 * when it starts it, so that each process loads and watches only what it runs.
 */
import { parseArgs } from "node:util";
import { actionsOf, isCoreCommand } from "../../application/extending/index.ts";
import type { PlaybookBundle, SignalTarget } from "../../model/index.ts";
import { GitChangeTracker } from "../adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../adapters/events/in-memory-event-bus.ts";
import {
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "../adapters/extensions/workspace-extensions.ts";
import { activateIfAlone } from "../adapters/handoff/cutover.ts";
import { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import { MermaidDiagramValidator } from "../adapters/validation/mermaid-diagram-validator.ts";
import { createUseCases } from "../shared/atelier.ts";
import {
  parseClaimForMs,
  resolveWorkspaceDir,
  unknownCommand,
} from "../shared/command-line.ts";
import { OPTIONS, type Values } from "../shared/options.ts";
import { resultOptionsOf } from "../shared/result-fields.ts";
import { helpText } from "./help.ts";

/** Commands that concern the whole workspace instead of one initiative. */
const WORKSPACE_COMMANDS: ReadonlySet<string> = new Set([
  "serve",
  "init",
  "finish",
  "signal renew",
  "playbook list",
  "initiative list",
  "initiative create",
  "initiative open",
  "recovery activate",
]);

export interface RunCliOptions {
  readonly playbooks?: readonly PlaybookBundle[];
}

/** Runs a command as a program. If it fails, only the message is shown, and the exit code is 1. */
export async function startCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<void> {
  try {
    await runCli(argv, options);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

export async function runCli(
  argv: readonly string[],
  options: RunCliOptions = {},
): Promise<void> {
  const [command, ...rest] = argv;
  const playbooks = options.playbooks ?? [];
  const help = () => helpText(resultOptionsOf(playbooks));

  if (command === "--skill") {
    const { values } = parseArgs({
      args: rest,
      options: { workspace: { type: "string", short: "w" } },
    });
    const { printSkill } = await import("../commands/about.ts");
    await printSkill(playbooks, values.workspace);
    return;
  }

  if (command === "--version" || command === "-V") {
    const { printVersion } = await import("../commands/about.ts");
    await printVersion();
    return;
  }

  if (!command || command === "--help" || command === "-h") {
    console.log(help());
    return;
  }

  /** With the options of result fields, which `finish` takes. */
  const parse = (strict: boolean, bundles: readonly PlaybookBundle[]) =>
    parseArgs({
      options: {
        ...Object.fromEntries(
          resultOptionsOf(bundles).map(
            ({ name }) => [name, { type: "string", multiple: true }] as const,
          ),
        ),
        ...OPTIONS.options,
      },
      allowPositionals: true,
      args: rest,
      strict,
    });
  let parsed: ReturnType<typeof parse>;
  let optionProblem: Error | undefined;
  try {
    parsed = parse(true, playbooks);
  } catch (err) {
    const [reason] = (err as Error).message.split(". ");
    optionProblem = new Error(
      `${reason}. \`atelier --help\` lists all options.`,
    );
    // An extension can add options to `finish`, so that is read again once it is loaded.
    if (isCoreCommand(command) && command !== "finish") throw optionProblem;
    // First find out whether there is such a command.
    parsed = parse(false, playbooks);
  }
  const { positionals } = parsed;
  let values = parsed.values as Values;
  const actions = actionsOf(command);
  const [action = "", ...others] = positionals;
  if (isCoreCommand(command)) {
    if (actions.length > 0 && !actions.includes(action)) {
      if (values.help) return console.log(help());
      throw unknownCommand(action ? [command, action] : [command]);
    }
    if (values.help) return console.log(help());
  }
  /** The command with its action, such as `page list`. */
  const name = actions.length > 0 ? `${command} ${action}` : command;
  /** What comes after the command. */
  let args: readonly string[] = actions.length > 0 ? others : positionals;

  if (command === "controller") {
    if (!values.initiative || args.length > 0) {
      throw new Error(
        "Usage: atelier controller --initiative <id> [--workspace <dir>] [--port <n>]",
      );
    }
    // Loaded only here, because nothing else needs it.
    const { runController } = await import(
      "../controller/controller-command.ts"
    );
    await runController({
      initiativeId: values.initiative,
      workspaceDir: resolveWorkspaceDir(values.workspace),
      ...(values.port === undefined
        ? {}
        : { url: `http://localhost:${values.port}` }),
    });
    return;
  }

  if (values.format && values.format !== "json" && values.format !== "text") {
    throw new Error("--format must be json or text.");
  }
  const workspaceDir = resolveWorkspaceDir(values.workspace);
  const repo = new FilesystemRepository(workspaceDir, playbooks);
  const events = new InMemoryEventBus();
  const useCases = createUseCases(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: name === "serve" ? "browser" : "cli",
    changes: new GitChangeTracker(workspaceDir, repo),
  });

  const extensions = await loadWorkspaceExtensions(workspaceDir);
  registerExtensionPlaybooks(useCases.loadPlaybooks, extensions);
  await useCases.checkVersions.checkVersions();
  if (command === "finish") {
    try {
      parsed = parse(true, useCases.loadPlaybooks.registry.list());
    } catch (err) {
      const [reason] = (err as Error).message.split(". ");
      throw new Error(`${reason}. \`atelier --help\` lists all options.`);
    }
    values = parsed.values as Values;
    args = parsed.positionals;
  }

  const context = {
    useCases,
    repo,
    workspaceDir,
    command,
    action,
    args,
    values,
  };

  if (!isCoreCommand(command)) {
    const contributor = (
      await useCases.listContributions.listContributors()
    ).find((c) => c.id === command);
    if (!contributor) throw unknownCommand([command]);
    if (optionProblem) throw optionProblem;
    const { runContributor } = await import("../commands/run.ts");
    const run = () => runContributor(context, contributor);
    return values.initiative === undefined
      ? run()
      : useCases.contentChanges.inInitiative(values.initiative, run);
  }

  // A listener waits if its initiative is not here, so it looks for it by itself.
  if (values.initiative === undefined || name === "listen") return execute();
  if (WORKSPACE_COMMANDS.has(name)) {
    throw new Error(`"${name}" does not take --initiative.`);
  }
  return useCases.contentChanges.inInitiative(values.initiative, execute);

  async function execute(): Promise<void> {
    if (name === "serve") return serve();
    if (name === "listen") return listen();
    const { runCommand } = await import("../commands/run.ts");
    await runCommand(name, context);
  }

  async function serve(): Promise<void> {
    const port = values.port === undefined ? undefined : Number(values.port);
    const selfDev = Boolean(values["self-dev"]);
    // A web app that reloads itself starts while programs from before the change still run.
    if (!selfDev && !process.execArgv.includes("--watch")) {
      const hint = await activateIfAlone(workspaceDir);
      if (hint) console.log(`[atelier] ${hint}`);
    }
    const { startAtelierServer } = await import("../web-server/server.ts");
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    const { promise: stopped, resolve: stop } = Promise.withResolvers<void>();
    for (const signal of signals) process.on(signal, stop);
    try {
      const { server, close } = await startAtelierServer({
        useCases,
        events,
        workspaceDir,
        ...(port === undefined ? {} : { port }),
        selfDev,
        extensions,
      });
      console.log(
        `Atelier running at http://localhost:${server.port} (workspace: ${workspaceDir}${selfDev ? ", self-dev" : ""})`,
      );
      try {
        await stopped;
      } finally {
        await close();
      }
    } finally {
      for (const signal of signals) process.off(signal, stop);
    }
  }

  async function listen(): Promise<void> {
    const { runListener } = await import("../listener/listen.ts");
    await runListener({
      useCases,
      workspaceDir,
      workspaceFlag: values.workspace,
      initiativeId: values.initiative,
      agentId: values.agent,
      name: values.name,
      roles: values.role,
      target: values.target as SignalTarget | undefined,
      once: Boolean(values.once),
      claimForMs: parseClaimForMs(values["claim-for"]),
    });
  }
}

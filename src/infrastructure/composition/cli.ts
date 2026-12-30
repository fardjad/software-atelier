/** Reads the command line and starts only the program that this invocation needs. */
import { parseArgs } from "node:util";
import {
  isCoreCommand,
  PlaybookRegistry,
} from "../../application/extending/index.ts";
import type { PlaybookBundle, SignalTarget } from "../../model/index.ts";
import { GitChangeTracker } from "../adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../adapters/events/in-memory-event-bus.ts";
import {
  extensionFailureText,
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
  reportExtensionFailure,
} from "../adapters/extensions/workspace-extensions.ts";
import { activateIfAlone } from "../adapters/handoff/cutover.ts";
import { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import { MermaidDiagramValidator } from "../adapters/validation/mermaid-diagram-validator.ts";
import { printVersion, skillText } from "../shared/about.ts";
import { createUseCases } from "../shared/atelier.ts";
import {
  checkCommandScope,
  parseCommand,
} from "../shared/command-arguments.ts";
import {
  parseClaimForMs,
  resolveWorkspaceDir,
} from "../shared/command-line.ts";
import { resultOptionsOf } from "../shared/result-fields.ts";
import { findWebApp } from "../shared/web-app.ts";
import { helpText } from "./help.ts";

/** The commands that work on the files. All others go through the web app. */
const ON_THE_FILES: ReadonlySet<string> = new Set([
  "serve",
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
  const help = () => console.log(helpText(resultOptionsOf(playbooks)));

  if (command === "--version" || command === "-V") return printVersion();
  if (!command || command === "--help" || command === "-h") return help();

  if (command === "--skill") {
    const {
      values: { workspace },
    } = parseArgs({
      args: rest,
      options: { workspace: { type: "string", short: "w" } },
    });
    if (workspace === undefined) {
      process.stdout.write(await skillText(new PlaybookRegistry(playbooks)));
      return;
    }
    const workspaceDir = resolveWorkspaceDir(workspace);
    const webApp = await findWebApp(workspaceDir);
    if (webApp) {
      const { runRemoteCommand } = await import("../commands/remote.ts");
      return runRemoteCommand(webApp, argv, workspace);
    }
    const { checkWithoutWebApp, noWebApp } = await import(
      "../commands/without-web-app.ts"
    );
    await checkWithoutWebApp(workspaceDir, playbooks);
    throw noWebApp(workspaceDir);
  }

  const parsed = parseCommand(command, rest, playbooks, true);
  const { name, args, values } = parsed;
  if (isCoreCommand(command) && values.help) return help();
  const workspaceDir = resolveWorkspaceDir(values.workspace);

  if (command === "controller") {
    if (!values.initiative || args.length > 0) {
      throw new Error(
        "Usage: atelier controller --initiative <id> [--workspace <dir>] [--port <n>]",
      );
    }
    const { runController } = await import(
      "../controller/controller-command.ts"
    );
    await runController({
      initiativeId: values.initiative,
      workspaceDir,
      ...(values.port === undefined
        ? {}
        : { url: `http://localhost:${values.port}` }),
    });
    return;
  }
  checkCommandScope(name, values);

  // It waits for the web app, which all other commands need at once.
  if (name === "listen") {
    const { runListener } = await import("../listener/listen.ts");
    await runListener({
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
    return;
  }
  if (name === "export" && !values.out) {
    throw new Error("Required: --out <dir>");
  }

  if (!ON_THE_FILES.has(name)) {
    const webApp = await findWebApp(workspaceDir);
    if (webApp) {
      if (name === "export") {
        const { runExport } = await import("../commands/export.ts");
        return runExport(webApp, values);
      }
      const { runRemoteCommand } = await import("../commands/remote.ts");
      return runRemoteCommand(webApp, argv, values.workspace, parsed.json);
    }
    const { checkWithoutWebApp, noWebApp } = await import(
      "../commands/without-web-app.ts"
    );
    const { isNew } = await checkWithoutWebApp(workspaceDir, playbooks);
    // Before there is a workspace, `init` creates it without a web app.
    if (name !== "init" || !isNew) throw noWebApp(workspaceDir);
  }

  const repo = new FilesystemRepository(workspaceDir, playbooks);
  const events = new InMemoryEventBus();
  const useCases = createUseCases(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: name === "serve" ? "browser" : "cli",
    changes: new GitChangeTracker(workspaceDir, repo),
  });

  const extensionFailures: string[] = [];
  const extensions = await loadWorkspaceExtensions(
    workspaceDir,
    (folder, error) => {
      reportExtensionFailure(folder, error);
      extensionFailures.push(extensionFailureText(folder, error));
    },
  );
  registerExtensionPlaybooks(useCases.loadPlaybooks, extensions);
  await useCases.checkVersions.checkVersions();

  if (name === "serve") {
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
        extensionFailures,
      });
      try {
        console.log(
          `Atelier running at http://localhost:${server.port} (workspace: ${workspaceDir}${selfDev ? ", self-dev" : ""})`,
        );
        await stopped;
      } finally {
        await close();
      }
    } finally {
      for (const signal of signals) process.off(signal, stop);
    }
    return;
  }

  const { runLocalCommand } = await import("../commands/local.ts");
  const run = () =>
    runLocalCommand(name, { useCases, repo, workspaceDir, values });
  if (values.initiative === undefined) await run();
  else await useCases.contentChanges.inInitiative(values.initiative, run);
}

/** Reads the command line and starts only the program that this invocation needs. */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  isCoreCommand,
  PlaybookRegistry,
} from "../../application/extending/index.ts";
import type { PlaybookBundle, SignalTarget } from "../../model/index.ts";
import { GitChangeTracker } from "../adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../adapters/events/in-memory-event-bus.ts";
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
import type { Connection } from "../shared/connection.ts";
import { connectionFinder } from "../shared/find-connection.ts";
import type { Machine } from "../shared/machine.ts";
import { resultOptionsOf } from "../shared/result-fields.ts";
import { helpText } from "./help.ts";

/** The commands that work on the files. All others go through the web app. */
const ON_THE_FILES: ReadonlySet<string> = new Set([
  "serve",
  "recovery activate",
]);

export interface RunCliOptions {
  readonly playbooks?: readonly PlaybookBundle[];
  /** Only a program for trying Atelier out has it. */
  readonly machine?: Machine;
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
  // With `--watch`, Bun keeps a program that has ended until a file changes or you press Ctrl+C again.
  if (process.execArgv.includes("--watch")) process.exit();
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
    const connection = await connect(workspaceDir, playbooks, options.machine);
    if (!connection.webApp) throw connection.problem;
    const { runRemoteCommand } = await import("../commands/remote.ts");
    return runRemoteCommand(connection, argv, workspace);
  }

  if (command === "auth") checkAuthAction(rest);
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
      ...(options.machine ? { machine: options.machine } : {}),
    });
    return;
  }
  checkCommandScope(name, values);

  if (command === "auth") {
    const { runAuth } = await import("../commands/auth/auth.ts");
    await runAuth({ ...parsed, workspaceDir, machine: options.machine });
    return;
  }

  // It waits for the web app, which all other commands need at once.
  if (name === "listen") {
    const { runListener } = await import("../listener/listen.ts");
    await runListener({
      workspaceDir,
      findConnection: connectionFinder(workspaceDir, options.machine),
      workspaceFlag: values.workspace,
      initiativeId: values.initiative,
      agentId: values.agent,
      name: values.name,
      roles: values.role,
      shared: Boolean(values.shared),
      target: values.target as SignalTarget | undefined,
      once: Boolean(values.once),
      claimForMs: parseClaimForMs(values["claim-for"]),
    });
    return;
  }
  if (name === "export" && !values.out) {
    throw new Error("Required: --out <dir>");
  }

  const readsCopy = name === "drift" && values["without-web-app"];
  if (!ON_THE_FILES.has(name) && !readsCopy) {
    const connection = await connect(workspaceDir, playbooks, options.machine);
    if (connection.webApp) {
      if (name === "export") {
        const { runExport } = await import("../commands/export.ts");
        return runExport(connection, values);
      }
      const { runRemoteCommand } = await import("../commands/remote.ts");
      return runRemoteCommand(connection, argv, values.workspace, parsed.json);
    }
    // Before there is a workspace, `init` creates it without a web app.
    if (name !== "init" || !connection.isNew) throw connection.problem;
  }

  const repo = new FilesystemRepository(workspaceDir, playbooks);
  const events = new InMemoryEventBus();
  const useCases = createUseCases(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: name === "serve" ? "browser" : "cli",
    changes: new GitChangeTracker(workspaceDir, repo),
  });

  const { machine } = options;
  if (readsCopy) {
    const { driftOfCopy } = await import("./drift-of-copy.ts");
    return driftOfCopy({ useCases, workspaceDir, command: parsed, machine });
  }
  if (name === "serve" && values.export !== undefined) {
    const { exportSite } = await import("./export-site.ts");
    const outDir = resolve(values.export);
    return exportSite({ useCases, workspaceDir, outDir, values, machine });
  }

  // Only the web app runs the code of extensions.
  if (name !== "serve") {
    await useCases.checkVersions.checkVersions();
    const { runLocalCommand } = await import("../commands/local.ts");
    const run = () =>
      runLocalCommand(name, { useCases, repo, workspaceDir, values });
    if (values.initiative === undefined) await run();
    else await useCases.contentChanges.inInitiative(values.initiative, run);
    return;
  }

  const { serve } = await import("./serve.ts");
  await serve({
    useCases,
    events,
    workspaceDir,
    values,
    ...(machine ? { machine } : {}),
  });
}

/** The web app that a command is for. Without one, what is wrong. */
async function connect(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[],
  machine: Machine | undefined,
): Promise<
  | Connection
  | { readonly webApp: null; readonly isNew: boolean; readonly problem: Error }
> {
  const connection = await connectionFinder(workspaceDir, machine)();
  if (connection.webApp) return connection;
  const { checkWithoutWebApp, noWebApp } = await import(
    "../commands/without-web-app.ts"
  );
  const { isNew } = connection.isElsewhere
    ? { isNew: false }
    : await checkWithoutWebApp(workspaceDir, playbooks);
  return {
    webApp: null,
    isNew,
    problem: noWebApp(workspaceDir, connection.help),
  };
}

/** The rules of a sandbox see only how a command starts, so the action has to come first. */
function checkAuthAction([first = ""]: readonly string[]): void {
  if (!first.startsWith("-") || first === "--help" || first === "-h") return;
  throw new Error(
    "Put the action directly after `auth`, and the options after it, as in: atelier auth request --workspace .atelier",
  );
}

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
import { DISK } from "../adapters/persistence/disk.ts";
import { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import { MermaidDiagramValidator } from "../adapters/validation/mermaid-diagram-validator.ts";
import { skillText, versionText } from "../shared/about.ts";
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
import { PROCESS, type Program } from "../shared/program.ts";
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
  /** What it has from its process. */
  readonly program?: Program;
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
  const { playbooks = [], machine, program = PROCESS } = options;
  const disk = machine?.disk ?? DISK;
  const print = (text: string) => program.out(`${text}\n`);
  const help = () => print(helpText(resultOptionsOf(playbooks)));

  if (command === "--version" || command === "-V") {
    return print(await versionText());
  }
  if (!command || command === "--help" || command === "-h") return help();

  if (command === "--skill") {
    const {
      values: { workspace },
    } = parseArgs({
      args: rest,
      options: { workspace: { type: "string", short: "w" } },
    });
    if (workspace === undefined) {
      program.out(await skillText(new PlaybookRegistry(playbooks)));
      return;
    }
    const workspaceDir = resolveWorkspaceDir(workspace, program);
    const connection = await connect(workspaceDir, options);
    if (!connection.webApp) throw connection.problem;
    const { runRemoteCommand } = await import("../commands/remote.ts");
    return runRemoteCommand(
      connection,
      argv,
      workspace,
      undefined,
      program,
      disk,
    );
  }

  if (command === "auth") checkAuthAction(rest);
  const parsed = parseCommand(command, rest, playbooks, true);
  const { name, args, values } = parsed;
  if (isCoreCommand(command) && values.help) return help();
  const workspaceDir = resolveWorkspaceDir(values.workspace, program);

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
      program,
      ...(values.port === undefined
        ? {}
        : { url: `http://localhost:${values.port}` }),
      ...(machine ? { machine } : {}),
    });
    return;
  }
  checkCommandScope(name, values);

  if (command === "auth") {
    const { runAuth } = await import("../commands/auth/auth.ts");
    await runAuth({ ...parsed, workspaceDir, machine, program });
    return;
  }

  // It waits for the web app, which all other commands need at once.
  if (name === "listen") {
    const { runListener } = await import("../listener/listen.ts");
    await runListener({
      workspaceDir,
      findConnection: connectionFinder(workspaceDir, machine, program.env),
      workspaceFlag: values.workspace,
      initiativeId: values.initiative,
      agentId: values.agent,
      name: values.name,
      roles: values.role,
      shared: Boolean(values.shared),
      target: values.target as SignalTarget | undefined,
      once: Boolean(values.once),
      claimForMs: parseClaimForMs(values["claim-for"]),
      program,
    });
    return;
  }
  if (name === "export" && !values.out) {
    throw new Error("Required: --out <dir>");
  }

  const readsCopy = name === "drift" && values["without-web-app"];
  if (!ON_THE_FILES.has(name) && !readsCopy) {
    const connection = await connect(workspaceDir, options);
    if (connection.webApp) {
      if (name === "export") {
        const { runExport } = await import("../commands/export.ts");
        return runExport(connection, values, program, disk);
      }
      const { runRemoteCommand } = await import("../commands/remote.ts");
      return runRemoteCommand(
        connection,
        argv,
        values.workspace,
        parsed.json,
        program,
        disk,
      );
    }
    // Before there is a workspace, `init` creates it without a web app.
    if (name !== "init" || !connection.isNew) throw connection.problem;
  }

  const repo = new FilesystemRepository(
    workspaceDir,
    playbooks,
    undefined,
    disk,
  );
  const events = new InMemoryEventBus();
  const useCases = createUseCases(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: name === "serve" ? "browser" : "cli",
    changes: new GitChangeTracker(workspaceDir, repo),
  });

  if (readsCopy) {
    const { driftOfCopy } = await import("./drift-of-copy.ts");
    return driftOfCopy({
      useCases,
      workspaceDir,
      command: parsed,
      machine,
      program,
    });
  }
  if (name === "serve" && values.export !== undefined) {
    const { exportSite } = await import("./export-site.ts");
    const outDir = resolve(program.folder, values.export);
    return exportSite({
      useCases,
      workspaceDir,
      outDir,
      values,
      machine,
      program,
    });
  }

  // Only the web app runs the code of extensions.
  if (name !== "serve") {
    await useCases.checkVersions.checkVersions();
    const { runLocalCommand } = await import("../commands/local.ts");
    const run = () =>
      runLocalCommand(name, {
        useCases,
        repo,
        workspaceDir,
        disk,
        values,
        program,
      });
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
    program,
    ...(machine ? { machine } : {}),
  });
}

/** The web app that a command is for. Without one, what is wrong. */
async function connect(
  workspaceDir: string,
  { playbooks = [], machine, program = PROCESS }: RunCliOptions,
): Promise<
  | Connection
  | { readonly webApp: null; readonly isNew: boolean; readonly problem: Error }
> {
  const connection = await connectionFinder(
    workspaceDir,
    machine,
    program.env,
  )();
  if (connection.webApp) return connection;
  const { checkWithoutWebApp, noWebApp } = await import(
    "../commands/without-web-app.ts"
  );
  const { isNew } = connection.isElsewhere
    ? { isNew: false }
    : await checkWithoutWebApp(workspaceDir, playbooks, machine?.disk);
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

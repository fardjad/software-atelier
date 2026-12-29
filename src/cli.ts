#!/usr/bin/env bun
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ParseArgsConfig, parseArgs } from "node:util";
import {
  driftedOf,
  outlineText,
  searchedHits,
  searchText,
} from "./application/agent-text.ts";
import {
  AtelierService,
  LISTENING_TTL_MS,
} from "./application/atelier-service.ts";
import {
  artifactContextText,
  cliList,
  closedIterationText,
  driftText,
  finishText,
  impactText,
  initiativesText,
  initiativeText,
  iterationsText,
  listView,
  NO_LIMIT,
  namedText,
  onCommandLine,
  pageListText,
  pageText,
  validationText,
} from "./application/cli-text.ts";
import {
  operationOutput,
  runContributorCommand,
} from "./application/contributor-command.ts";
import {
  allOperationsOf,
  describeOperation,
} from "./application/contributors.ts";
import { actionsOf, isCoreCommand } from "./application/core-commands.ts";
import { parseImpact } from "./application/impact-input.ts";
import {
  InitiativeIdError,
  InitiativeNotFoundError,
  NoInitiativeError,
  RecordIdError,
} from "./application/initiative-errors.ts";
import { PlaybookRegistry } from "./application/playbook-registry.ts";
import {
  listExternalAgentsText,
  runRoleCommand,
} from "./application/role-command.ts";
import {
  findSource,
  overviewLine,
  relatedSources,
  resultText,
} from "./application/source-overview.ts";
import { GitChangeTracker } from "./infrastructure/adapters/changes/git-change-tracker.ts";
import { scanDocsExplorer } from "./infrastructure/adapters/docs/filesystem-docs-scanner.ts";
import { getEmbeddedAssets } from "./infrastructure/adapters/embedded-assets.ts";
import { InMemoryEventBus } from "./infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  extensionFilesVersion,
  isAbandoned,
  restartProcess,
} from "./infrastructure/adapters/extensions/restart-on-fix.ts";
import {
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "./infrastructure/adapters/extensions/workspace-extensions.ts";
import {
  activateIfAlone,
  handOff,
} from "./infrastructure/adapters/handoff/cutover.ts";
import { FilesystemRepository } from "./infrastructure/adapters/persistence/filesystem-repository.ts";
import { MermaidDiagramValidator } from "./infrastructure/adapters/validation/mermaid-diagram-validator.ts";
import { startAtelierServer } from "./infrastructure/web-server/server.ts";
import { exportStaticSite } from "./infrastructure/web-server/static-export.ts";
import {
  computePageRevision,
  type ExternalAgent,
  type MarkdownPatchHunk,
  type Operation,
  oneLine,
  type PageType,
  type PhaseId,
  type PlaybookBundle,
  type RecordRef,
  type SearchRecordKind,
  type SearchScopeFilter,
  type SignalTarget,
  suggestIteration,
  type TaskResultKind,
  waitingFor,
} from "./model/index.ts";
import { shellQuote } from "./model/shell-quote.ts";

function resolveWorkspaceDir(flag?: string): string {
  return resolve(flag ?? process.env.ATELIER_WORKSPACE ?? ".atelier");
}

const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** Prints the instructions for agents. With a workspace, they include what its extensions add. */
async function printEmbeddedSkill(
  playbooks: readonly PlaybookBundle[],
  workspaceFlag: string | undefined,
): Promise<void> {
  const registry = new PlaybookRegistry(playbooks);
  if (workspaceFlag !== undefined) {
    registerExtensionPlaybooks(
      {
        registerPlaybookBundle: (bundle) => registry.register(bundle),
        registerOperations: (owner, operations) =>
          registry.registerOperations(owner, operations),
      },
      await loadWorkspaceExtensions(resolveWorkspaceDir(workspaceFlag)),
    );
  }
  const embedded = getEmbeddedAssets();
  let baseContent = "";
  if (embedded) {
    baseContent = embedded.skillMd;
  } else {
    const skillFile = Bun.file(join(PACKAGE_ROOT, "SKILL.md"));
    if (!(await skillFile.exists())) {
      throw new Error("Embedded SKILL.md not found in Atelier installation.");
    }
    baseContent = await skillFile.text();
  }
  const fragments = [
    formatOperations(registry),
    ...registry.list().map((b) => b.manifest.skillFragment?.trim()),
  ].filter((f): f is string => Boolean(f));
  const full =
    fragments.length > 0
      ? `${baseContent.trimEnd()}\n\n${fragments.join("\n\n")}\n`
      : baseContent.endsWith("\n")
        ? baseContent
        : `${baseContent}\n`;
  process.stdout.write(full);
}

function formatOperations(registry: PlaybookRegistry): string {
  const table = (operations: readonly Operation[]) => [
    "",
    "| Operation | What it does |",
    "| --- | --- |",
    ...operations.map((op) => `| \`${op.name}\` | ${op.description} |`),
  ];
  return [
    "## Operations",
    "",
    "An operation does in one call what otherwise takes several. If it reports a conflict, it changed nothing. Read what the conflict is about, correct the input, and run it again.",
    "",
    "Those of Core work in every initiative. Show the input and the result with `atelier operation describe <name>`, and run one with `atelier operation run <name> --json <path-or-json>`.",
    ...table(registry.coreOperations()),
    ...registry.contributors().flatMap((contributor) => {
      const { id, name, playbookId } = contributor;
      const operations = allOperationsOf(contributor);
      if (operations.length === 0) return [];
      return [
        "",
        `Those of ${name} ${playbookId ? `work in initiatives with the Playbook \`${playbookId}\`` : "work in every initiative"}. Show the input and the result with \`atelier ${id} <operation> --help\`, and run one with \`atelier ${id} <operation> --json <path-or-json>\`.`,
        ...table(operations),
      ];
    }),
  ].join("\n");
}

async function printVersion(): Promise<void> {
  const embedded = getEmbeddedAssets();
  if (embedded) {
    console.log(`${embedded.name} ${embedded.version}`);
    return;
  }
  const pkg = (await Bun.file(join(PACKAGE_ROOT, "package.json")).json()) as {
    name?: string;
    version?: string;
  };
  console.log(`${pkg.name ?? "software-atelier"} ${pkg.version ?? "0.0.0"}`);
}

function listenAgainCommand(
  workspaceFlag: string | undefined,
  target?: SignalTarget,
  agent?: Omit<ExternalAgent, "listeningUntil">,
  initiativeId: string | undefined = agent?.initiativeId,
): string {
  const wsArg = workspaceFlag ?? process.env.ATELIER_WORKSPACE ?? ".atelier";
  const only = target ?? agent?.target;
  const targetPart = only ? ` --target ${only}` : "";
  const agentPart = agent
    ? [
        ` --agent ${agent.id}`,
        ...(agent.name === agent.id
          ? []
          : [` --name ${shellQuote(agent.name)}`]),
        ...(agent.roles ?? []).map((r) => ` --role ${r}`),
      ].join("")
    : " --agent <your-name>";
  return `atelier listen${agentPart} --initiative ${initiativeId ?? "<id>"} --workspace ${shellQuote(wsArg)}${targetPart} --once`;
}

function isTaskResultKind(value: string | undefined): value is TaskResultKind {
  return (
    value === "done" ||
    value === "failed" ||
    value === "skipped" ||
    value === "waiting"
  );
}

/** Reads the result of a check, such as `2=failed: the total is wrong`. */
function parseCheck(value: string) {
  const [, number, result, note] =
    /^(\d+)=(passed|failed|not-run)(?::\s*(.+))?$/s.exec(value) ?? [];
  if (!number) {
    throw new Error(
      `"${value}" is not the result of a check. Use for example 1=passed, or "2=failed: the total is wrong".`,
    );
  }
  return {
    number: Number(number),
    result: result as "passed" | "failed" | "not-run",
    ...(note ? { note } : {}),
  };
}

function parseRecordRef(value: string): RecordRef {
  const slash = value.indexOf("/");
  const collection = value.slice(0, slash);
  const id = value.slice(slash + 1);
  if (slash < 1 || !id) {
    throw new Error("--waits-for must look like <collection>/<id>.");
  }
  return { collection, id };
}

function parseClaimForMs(minutes: string | undefined): number | undefined {
  if (minutes === undefined) return undefined;
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("--claim-for must be a positive number of minutes.");
  }
  return value * 60_000;
}

async function readJsonArg(value: string): Promise<unknown> {
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const file = Bun.file(value);
  if (await file.exists()) {
    return file.json();
  }
  return JSON.parse(value);
}

const DEFAULT_PORT = 4173;
/** How many places of a search are shown, if nothing else is asked for. */
const SEARCH_COUNT = 40;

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

function parseNonEmptyList(raw: string, option: string): string[] {
  const items = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.length === 0) {
    throw new Error(`${option} must not be empty.`);
  }
  return items;
}

const unknownCommand = (words: readonly string[]) =>
  new Error(
    `There is no command "${["atelier", ...words].join(" ")}". \`atelier --help\` lists all commands, and \`atelier --skill\` has the instructions for agents.`,
  );

const OPTIONS = {
  allowPositionals: true,
  options: {
    workspace: { type: "string", short: "w" },
    initiative: { type: "string" },
    port: { type: "string", short: "p" },
    "self-dev": { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
    strict: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
    verbose: { type: "boolean", default: false },
    "no-guidance": { type: "boolean", default: false },
    "no-limit": { type: "boolean", default: false },
    from: { type: "string" },
    match: { type: "string" },
    format: { type: "string" },
    target: { type: "string" },
    once: { type: "boolean", default: false },
    stop: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    wait: { type: "string" },
    claim: { type: "string" },
    as: { type: "string" },
    "waits-for": { type: "string", multiple: true },
    next: { type: "string" },
    check: { type: "string", multiple: true },
    about: { type: "string", multiple: true },
    agent: { type: "string" },
    name: { type: "string" },
    role: { type: "string", multiple: true },
    changes: { type: "boolean", default: false },
    file: { type: "string" },
    "claim-for": { type: "string" },
    "if-revision": { type: "string" },
    summary: { type: "string" },
    title: { type: "string" },
    goal: { type: "string" },
    playbook: { type: "string" },
    phases: { type: "string" },
    kind: { type: "string" },
    slug: { type: "string" },
    phase: { type: "string" },
    type: { type: "string" },
    order: { type: "string" },
    parent: { type: "string" },
    "depends-on": { type: "string" },
    keep: { type: "string", multiple: true },
    add: { type: "string", multiple: true },
    body: { type: "string" },
    id: { type: "string" },
    collection: { type: "string" },
    json: { type: "string" },
    section: { type: "string" },
    find: { type: "string" },
    replace: { type: "string" },
    append: { type: "boolean", default: false },
    scope: { type: "string" },
    path: { type: "string" },
    page: { type: "string" },
    tree: { type: "string" },
    limit: { type: "string" },
    out: { type: "string" },
    enable: { type: "string" },
    disable: { type: "string" },
  },
} as const satisfies ParseArgsConfig;

type Values = ReturnType<typeof parseArgs<typeof OPTIONS>>["values"];

const HELP = `atelier: a workspace in which you and your agents plan, decide, and review

Usage: atelier <command> [options]

Work with the browser and with agents:
  serve [--port <n>] [--self-dev]
  listen --agent <id> --initiative <id> [--name <text>] [--role <role>]... [--target workspace|self-dev] [--once]
         [--claim-for <minutes>]
    --agent: who listens, such as claude-code. The user can choose this agent for a task.
    --initiative: the agent only gets work of this one.
    --name: what the user sees. Without it, that is the id.
    --role: a role that the agent takes, such as reviewer. Without it, the agent takes all of them.
  finish <task-id>... --claim <claim-id> --as done|failed|skipped --summary <text> [--next <text>]
         [--check <number>=passed|failed|not-run[: <note>]]... [--about <step-id>]...
    --next: what the agent that continues should know. Atelier lists the changed files itself.
    --check: the result of one of the \`checks\` of the task. One that you leave out counts as not run.
    --about: with failed, an earlier step that has to be done again because of what you found.
  finish <task-id>... --claim <claim-id> --waits-for <collection>/<id>... [--summary <text>]
  signal finish <signal-id> --summary <text> [--claim <claim-id>] [--verbose]
    Marks everything that is left in a signal as done.
  signal renew <signal-id> --claim <claim-id> [--claim-for <minutes>]
  signal release <signal-id> [--claim <claim-id>]
  result list [<step-id>]
  result get <step-id> [--changes [--file <path, page:<slug>, or record:<collection>:<id>>]]

Finishing a change after a crash:
  recovery activate [--stop] [--wait <minutes>] [--force]
    Turns it on for a workspace that an earlier version used. It refuses while other Atelier
    processes use the workspace, because an earlier version could overwrite a half-saved change.
    --stop: pause new work, wait for built-in agents to finish theirs, and stop these processes.
    --wait: how long to wait for them. Without it, 60 minutes.
    --force: you stopped everything yourself, on a system where Atelier cannot check that.

Built-in agents:
  controller --initiative <id> [--port <n>]
    Runs the agents of one initiative until you press Ctrl+C. The web app has to run on this port.
  role list
  role tools [<role>,...|all]
  role set-tools <role>,...|all [--disable <name>,...] [--enable <name>,...]
    Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>. A * matches anything. --disable applies first.
  agent list
    Lists external agents that listen or have listened.

Initiatives:
  init --title <t> [--id <initiative-id>] [--goal <g>] [--playbook <id>]
  initiative list
  initiative get
  initiative create --title <t> [--id <initiative-id>] [--goal <g>] [--playbook <id>]
  initiative open --id <initiative-id>
  initiative update [--title <t>] [--goal <g>] [--phases p1,p2]
  playbook list

Pages:
  outline [--phase <p>]
  page list [--phase <p>] [--verbose]
  page get <slug> [--no-guidance]
  page upsert --slug <s> --phase <p> --title <t> [--type <page type>] [--order <n>] [--parent <slug>] [--depends-on a,b]
              --summary <s> --body <b> [--if-revision <rev>] [--verbose]
  page patch <slug> [--section <heading> [--append] --replace <text> | --find <old> --replace <new> | --json <edits>]
             [--if-revision <rev>] [--verbose]
  page delete --slug <s>
  page scaffold [--phase <p>] [--verbose]
    Creates the pages that the templates of the Playbook suggest.

Pages and records:
  artifact get <id>
    A page or a record with what it builds on, what builds on it, and its comments. The id is page:<slug> or
    record:<collection>:<id>.
  drift [--all]
  reconcile [--id id1,id2] [--verbose]
  validate [--strict]
  search <query> [--scope all|docs|workspace] [--path <prefix>] [--phase <p>] [--page <slug>] [--tree <slug>]
         [--collection <name>] [--kind <csv>] [--limit <n>]
  operation list
  operation describe <name>
  operation run <name> --json <path-or-json>

Iterations and Atelier Impact:
  iteration list [--verbose]
  iteration close [--summary <text>] [--keep <slug>]... [--add <slug>]... [--verbose]
    Moves everything that is settled into a new iteration. Pages that the Playbook groups go
    together, and a page that something else still needs stays, with a copy in the iteration.
    --keep: a page that stays, together with the pages that belong to it.
    --add: a page that is not settled, if nothing needs it any more.
  impact get
  impact save --json <path-or-json> [--verbose]
  export --out <dir>
    Writes a website that shows the initiative and cannot change it.

Playbooks and extensions:
  <id> --help
    Each Playbook and extension has a command with its records, page templates, phases, and operations.

Output:
  Commands print short text, with the ids and revisions that the next command needs.
  --format json       Print JSON instead, for a script. listen, record get, operation describe, and
                      --help of an operation print JSON without it.
  --no-limit          Print a list completely. Without it, a list over 350 lines or 10 KB says how many
                      entries there are and how to get the rest.
  --from <n>          Start a list at this entry.
  --verbose           Print what is listed or saved completely.

Options:
  --workspace <dir>   The folder of the workspace. Without it, .atelier
  --initiative <id>   Read or change this initiative instead of the open one
  --skill             Print the instructions for agents, including extensions with --workspace
  --version, -V       Print version and exit
  --help, -h          Show this help
`;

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

  if (command === "--skill") {
    const { values } = parseArgs({
      args: rest,
      options: { workspace: { type: "string", short: "w" } },
    });
    await printEmbeddedSkill(playbooks, values.workspace);
    return;
  }

  if (command === "--version" || command === "-V") {
    await printVersion();
    return;
  }

  if (!command || command === "--help" || command === "-h") {
    console.log(HELP);
    return;
  }

  const parse = (strict: boolean) =>
    parseArgs({ ...OPTIONS, args: rest, strict });
  let parsed: ReturnType<typeof parse>;
  let optionProblem: Error | undefined;
  try {
    parsed = parse(true);
  } catch (err) {
    const [reason] = (err as Error).message.split(". ");
    optionProblem = new Error(
      `${reason}. \`atelier --help\` lists all options.`,
    );
    if (isCoreCommand(command)) throw optionProblem;
    // First find out whether there is such a command.
    parsed = parse(false);
  }
  const { positionals } = parsed;
  const values = parsed.values as Values;
  const actions = actionsOf(command);
  const [action = "", ...others] = positionals;
  if (isCoreCommand(command)) {
    if (actions.length > 0 && !actions.includes(action)) {
      if (values.help) return console.log(HELP);
      throw unknownCommand(action ? [command, action] : [command]);
    }
    if (values.help) return console.log(HELP);
  }
  /** The command with its action, such as `page list`. */
  const name = actions.length > 0 ? `${command} ${action}` : command;
  /** What comes after the command. */
  const args = actions.length > 0 ? others : positionals;

  if (command === "controller") {
    if (!values.initiative || args.length > 0) {
      throw new Error(
        "Usage: atelier controller --initiative <id> [--port <n>]",
      );
    }
    // Loaded only here, because nothing else needs it.
    const { runController } = await import(
      "./infrastructure/controller/controller-command.ts"
    );
    await runController({
      initiativeId: values.initiative,
      url: `http://localhost:${values.port ?? DEFAULT_PORT}`,
    });
    return;
  }

  if (values.format && values.format !== "json" && values.format !== "text") {
    throw new Error("--format must be json or text.");
  }
  const asJson = values.format === "json";
  const view = listView(values.from, values["no-limit"]);
  /** What a script gets, or else what a person or a model reads. */
  const print = async (
    json: () => string,
    text: () => string | Promise<string>,
  ) => console.log(asJson ? json() : await text());
  const workspaceDir = resolveWorkspaceDir(values.workspace);
  const verbose = Boolean(values.verbose);
  const ifRevision = values["if-revision"];
  const repo = new FilesystemRepository(workspaceDir, playbooks);
  const events = new InMemoryEventBus();
  const service = new AtelierService(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: name === "serve" ? "browser" : "cli",
    changes: new GitChangeTracker(workspaceDir, repo),
  });

  const drifted = async () => driftedOf((await service.getSnapshot()).drift);

  const extensions = await loadWorkspaceExtensions(workspaceDir);
  registerExtensionPlaybooks(service, extensions);
  await service.checkVersions();

  if (!isCoreCommand(command)) {
    const contributor = (await service.listContributors()).find(
      (c) => c.id === command,
    );
    if (!contributor) throw unknownCommand([command]);
    if (optionProblem) throw optionProblem;
    const run = async () => {
      const { json } = values;
      const result = await runContributorCommand({
        service,
        contributor,
        args,
        help: values.help,
        id: values.id,
        phase: values.phase,
        ifRevision,
        verbose,
        json: asJson,
        view,
        match: values.match,
        readJson: async () =>
          json === undefined ? undefined : readJsonArg(json),
      }).catch((err: unknown) => {
        if (!(err instanceof RecordIdError)) throw err;
        throw new Error(`${err.message} Set it with --id.`);
      });
      if (!result) throw unknownCommand([command, ...args.slice(0, 2)]);
      if (result.error) console.error(result.text);
      else console.log(result.text);
      if (result.failed) process.exitCode = 1;
    };
    return values.initiative === undefined
      ? run()
      : service.inInitiative(values.initiative, run);
  }

  // A listener waits if its initiative is not here, so it looks for it by itself.
  if (values.initiative === undefined || name === "listen") return execute();
  if (WORKSPACE_COMMANDS.has(name)) {
    throw new Error(`"${name}" does not take --initiative.`);
  }
  return service.inInitiative(values.initiative, execute);

  async function listOfInitiatives(): Promise<string> {
    const [known, refused] = await Promise.all([
      service.listInitiatives(),
      service.listRefusedInitiatives(),
    ]);
    const names = known.map((i) => `${i.id} (${i.title})`);
    return [
      names.length > 0
        ? `There are: ${names.join(", ")}.`
        : "This workspace has none.",
      ...refused.map((r) => r.reason),
    ].join(" ");
  }

  function coreOperation(name: string | undefined): Operation {
    const known = service.playbookRegistry.coreOperations();
    const names = known.map((o) => o.name).join(", ");
    if (!name) {
      throw new Error(`Say which operation you mean. Core has: ${names}.`);
    }
    const found = known.find((o) => o.name === name);
    if (found) return found;
    const [owner] = service.playbookRegistry
      .contributors()
      .filter((c) => allOperationsOf(c).some((o) => o.name === name));
    throw new Error(
      owner
        ? `"${name}" is not an operation of Core. Use \`atelier ${owner.id} ${name}\`.`
        : `There is no operation named "${name}". Core has: ${names}.`,
    );
  }

  async function createInitiative(title: string): Promise<void> {
    const initiative = await service
      .createInitiative({
        title,
        ...(values.id ? { id: values.id } : {}),
        ...(values.goal ? { goal: values.goal } : {}),
        ...(values.playbook ? { playbookId: values.playbook } : {}),
      })
      .catch((err: unknown) => {
        if (!(err instanceof InitiativeIdError)) throw err;
        throw new Error(`${err.message} Set it with --id.`);
      });
    await print(
      () => JSON.stringify(initiative, null, 2),
      () =>
        `Created the initiative ${initiative.id} (${oneLine(initiative.title)}) with the Playbook ${initiative.playbookId}.`,
    );
  }

  async function execute(): Promise<void> {
    switch (name) {
      case "serve": {
        const port = Number(values.port ?? DEFAULT_PORT);
        const selfDev = Boolean(values["self-dev"]);
        // A web app that reloads itself starts while programs from before the change still run.
        if (!selfDev && !process.execArgv.includes("--watch")) {
          const hint = await activateIfAlone(workspaceDir);
          if (hint) console.log(`[atelier] ${hint}`);
        }
        const { server } = await startAtelierServer({
          service,
          events,
          workspaceDir,
          port,
          selfDev,
          extensions,
        });
        console.log(
          `Atelier running at http://localhost:${server.port} (workspace: ${workspaceDir}${selfDev ? ", self-dev" : ""})`,
        );
        await new Promise(() => {});
        break;
      }

      case "recovery activate": {
        const minutes = values.wait === undefined ? 60 : Number(values.wait);
        if (!Number.isFinite(minutes) || minutes < 0) {
          throw new Error("--wait must be a number of minutes.");
        }
        const message = await handOff({
          workspaceDir,
          listSignals: () => repo.listSignals(),
          stop: Boolean(values.stop),
          force: Boolean(values.force),
          waitMs: minutes * 60_000,
          // What happens meanwhile is not part of the result.
          log: (text) => console.error(text),
        });
        await print(
          () => JSON.stringify({ ok: true, message }),
          () => message,
        );
        break;
      }

      case "listen": {
        const target = values.target as SignalTarget | undefined;
        const once = Boolean(values.once);
        const claimForMs = parseClaimForMs(values["claim-for"]);
        if (!values.agent) {
          throw new Error(
            "Say which agent listens, so that the user can choose it: atelier listen --agent claude-code --initiative <id> --once. Add --role <role> if it does not take all roles.",
          );
        }
        if (!values.initiative) {
          throw new Error(
            `Say with --initiative for which initiative the agent works. ${await listOfInitiatives()}`,
          );
        }
        const agent = {
          id: values.agent,
          name: values.name?.trim() || values.agent,
          ...(values.role ? { roles: values.role } : {}),
          ...(target ? { target } : {}),
        };
        let announcedAt = 0;
        const warned = new Set<string>();
        const loadedVersion = extensionFilesVersion(workspaceDir);
        let heldBack = false;
        /** Its local name, so that another initiative with the same id does not get this agent. */
        let localName: string | undefined;
        let saidThatItWaits = false;
        for (;;) {
          if (isAbandoned()) return;
          if (
            heldBack &&
            extensionFilesVersion(workspaceDir) !== loadedVersion
          ) {
            await Bun.sleep(300); // Let an editor finish saving.
            console.error("[atelier] An extension changed. Loading it again.");
            await restartProcess();
          }
          heldBack = false;
          await service.checkVersions();
          const found = await service.findInitiative(
            localName ?? values.initiative,
          );
          if (!found) {
            const others = await service.listInitiatives();
            if (!localName && others.length > 0) {
              throw new Error(
                `There is no initiative "${values.initiative}". ${await listOfInitiatives()}`,
              );
            }
            if (!saidThatItWaits) {
              const sameId = others.some((i) => i.id === values.initiative);
              console.error(
                !localName
                  ? `[atelier] This workspace has no initiative yet. Waiting for "${values.initiative}".`
                  : sameId
                    ? `[atelier] Another initiative has the id "${values.initiative}" now. Waiting for the one from before. Start the listener again to work for the new one.`
                    : `[atelier] The initiative "${values.initiative}" is not here now, for example because of another branch. Waiting until it is back.`,
              );
            }
            saidThatItWaits = true;
            await Bun.sleep(400);
            continue;
          }
          if (saidThatItWaits) {
            console.error(`[atelier] The initiative "${found.id}" is here.`);
            saidThatItWaits = false;
          }
          localName = found.localName;
          const own = { ...agent, initiativeId: found.id };
          const claim = async () => {
            if (Date.now() - announcedAt > LISTENING_TTL_MS / 3) {
              await service.announceExternalAgent(own);
              announcedAt = Date.now();
            }
            return service.claimNextSignal(
              target,
              claimForMs,
              (initiativeId) => {
                heldBack = true;
                if (warned.has(initiativeId)) return;
                warned.add(initiativeId);
                console.error(
                  `[atelier] Work from initiative "${initiativeId}" is held back because its Playbook is not loaded. It continues when the extension that provides it is fixed.`,
                );
              },
              {
                external: true,
                initiativeId: own.initiativeId,
                agent: agent.id,
                ...(values.role ? { roles: values.role } : {}),
              },
            );
          };
          const claimed = await claim().catch((err: unknown) => {
            // The branch changed just now. The next round says so.
            if (
              err instanceof InitiativeNotFoundError ||
              err instanceof NoInitiativeError
            )
              return null;
            throw err;
          });
          if (claimed) {
            const payload = {
              ...claimed.signal,
              claimId: claimed.claimId,
              // Other agents can have the rest of the signal.
              tasks: claimed.tasks,
              ...(claimed.together.length > 0
                ? {
                    together: claimed.together.map((work) => ({
                      id: work.signal.id,
                      tasks: work.tasks,
                    })),
                  }
                : {}),
              ...(claimed.contextBundle
                ? { contextBundle: claimed.contextBundle }
                : {}),
              nextStep: {
                initiative: `Add --initiative ${claimed.signal.initiativeId} to every command that reads or changes this initiative.`,
                finish: `atelier finish <task-id>... --claim ${claimed.claimId} --as done|failed|skipped --summary "..."`,
                waitForUser: `atelier finish <task-id>... --claim ${claimed.claimId} --waits-for questions/<id> (repeat it for several questions)`,
                finishAll: `atelier signal finish ${claimed.signal.id} --claim ${claimed.claimId} --summary "..."`,
                renew: `atelier signal renew ${claimed.signal.id} --claim ${claimed.claimId}`,
                listenAgain: listenAgainCommand(
                  values.workspace,
                  target,
                  // With what the user changed in the meantime.
                  await service.announceExternalAgent(own),
                ),
              },
            };
            console.log(JSON.stringify(payload));
            if (once) return;
          }
          await Bun.sleep(400);
        }
      }

      case "signal finish": {
        const id = args[0];
        if (!id || !values.summary) {
          throw new Error(
            "Usage: atelier signal finish <signal-id> --summary <text>",
          );
        }
        const agent = values.claim && (await service.stayForNext(values.claim));
        const completed = await service.finishSignal(
          id,
          values.summary,
          values.claim,
        );
        const listenAgain = listenAgainCommand(
          values.workspace,
          undefined,
          agent || undefined,
          completed.initiativeId,
        );
        await print(
          () =>
            verbose
              ? JSON.stringify(
                  { ...completed, nextStep: { listenAgain } },
                  null,
                  2,
                )
              : JSON.stringify({
                  ok: true,
                  id: completed.id,
                  status: completed.status,
                  listenAgain,
                }),
          () =>
            [
              `Finished signal ${completed.id}. status: ${completed.status}`,
              `listenAgain: ${listenAgain}`,
              ...(verbose ? [JSON.stringify(completed, null, 1)] : []),
            ].join("\n"),
        );
        break;
      }

      case "finish": {
        const awaited = (values["waits-for"] ?? []).map(parseRecordRef);
        const result = awaited.length > 0 ? "waiting" : values.as;
        if (
          args.length === 0 ||
          !values.claim ||
          (awaited.length > 0 && values.as) ||
          !isTaskResultKind(result)
        ) {
          throw new Error(
            "Usage: atelier finish <task-id>... --claim <claim-id> (--as done|failed|skipped --summary <text> [--next <text>] [--check <number>=<result>]... [--about <step-id>]... | --waits-for <collection>/<id>...)",
          );
        }
        const agent = await service.stayForNext(values.claim);
        const outcome = await service.finishTasks({
          taskIds: args,
          claimId: values.claim,
          result,
          ...(values.summary ? { summary: values.summary } : {}),
          ...(values.next ? { next: values.next } : {}),
          ...(values.check ? { checks: values.check.map(parseCheck) } : {}),
          ...(values.about ? { about: values.about } : {}),
          ...waitingFor(awaited),
        });
        const listenAgain =
          outcome.remaining.length === 0
            ? listenAgainCommand(values.workspace, undefined, agent)
            : undefined;
        await print(
          () =>
            JSON.stringify({
              ok: true,
              ...outcome,
              ...(outcome.answer
                ? {
                    note: "This is already settled, so nothing waits for it. Continue with the answer.",
                  }
                : {}),
              ...(listenAgain ? { listenAgain } : {}),
            }),
          () => finishText(outcome, listenAgain),
        );
        break;
      }

      case "result list": {
        const sources = await service.listSourceOverview();
        const id = args[0];
        const shown = id
          ? relatedSources(findSource(sources, id), sources)
          : sources;
        await print(
          () => JSON.stringify(shown, null, 2),
          () =>
            cliList(view, {
              entries: shown.map(overviewLine),
              what: "Steps",
              empty: id
                ? `Nothing is related to "${id}".`
                : "There are no steps.",
              more: onCommandLine("For only what is related, name a step."),
            }),
        );
        break;
      }

      case "result get": {
        const id = args[0];
        if (!id || (values.file && !values.changes)) {
          throw new Error(
            "Usage: atelier result get <step-id> [--changes [--file <path, page:<slug>, or record:<collection>:<id>>]]",
          );
        }
        const source = findSource(await service.listSourceOverview(), id);
        if (!values.changes) {
          console.log(resultText(source));
          break;
        }
        const changes = await service.readSourceChanges(source, values.file);
        if (changes === null) {
          throw new Error(
            `The changes of "${id}" are not on this machine. Use Git, or read the files.`,
          );
        }
        console.log(changes || "Nothing changed there.");
        break;
      }

      case "signal renew": {
        const id = args[0];
        if (!id || !values.claim) {
          throw new Error(
            "Usage: atelier signal renew <signal-id> --claim <claim-id>",
          );
        }
        const renewed = await service.renewSignalClaim(
          id,
          values.claim,
          parseClaimForMs(values["claim-for"]),
        );
        await print(
          () =>
            JSON.stringify({
              ok: true,
              id: renewed.id,
              claimExpiresAt: renewed.claimExpiresAt,
            }),
          () =>
            `Renewed signal ${renewed.id}. claimExpiresAt: ${renewed.claimExpiresAt}`,
        );
        break;
      }

      case "signal release": {
        const id = args[0];
        if (!id) throw new Error("Usage: atelier signal release <signal-id>");
        const released = await service.releaseSignal(id, values.claim);
        await print(
          () =>
            JSON.stringify({
              ok: true,
              id: released.id,
              status: released.status,
            }),
          () => `Released signal ${released.id}. status: ${released.status}`,
        );
        break;
      }

      case "init": {
        const { title } = values;
        if (!title) {
          throw new Error(
            'Usage: atelier init --title "<title>" [--id <id>] [--goal <goal>] [--playbook <id>]',
          );
        }
        const [first] = await service.listInitiatives();
        if (first) {
          throw new Error(
            `This workspace has an initiative already: "${first.id}" (${first.title}). Nothing was changed. To create another one, use atelier initiative create --title "<title>".`,
          );
        }
        await createInitiative(title);
        break;
      }

      case "initiative update": {
        const initiative = await service.updateInitiative({
          ...(values.title ? { title: values.title } : {}),
          ...(values.goal ? { goal: values.goal } : {}),
          ...(values.phases !== undefined
            ? {
                enabledPhases: parseNonEmptyList(values.phases, "--phases"),
              }
            : {}),
        });
        await print(
          () => JSON.stringify(initiative, null, 2),
          () =>
            [
              `Saved the initiative ${initiative.id}.`,
              `title: ${oneLine(initiative.title)}`,
              `goal: ${oneLine(initiative.goal)}`,
              `phases: ${initiative.enabledPhases.join(", ")}`,
            ].join("\n"),
        );
        break;
      }

      case "playbook list": {
        const list = await service.listPlaybooks();
        await print(
          () => JSON.stringify({ playbooks: list }, null, 2),
          () =>
            namedText(
              list.map((p) => ({
                name: p.id,
                description: `${p.name}: ${p.description}`,
              })),
              "Playbooks",
              view,
            ),
        );
        break;
      }

      case "initiative list": {
        const initiatives = await service.listInitiatives();
        const refusedInitiatives = await service.listRefusedInitiatives();
        await print(
          () =>
            JSON.stringify(
              {
                initiatives,
                ...(refusedInitiatives.length > 0
                  ? { refusedInitiatives }
                  : {}),
              },
              null,
              2,
            ),
          () => initiativesText(initiatives, refusedInitiatives, view),
        );
        break;
      }

      case "initiative create": {
        if (!values.title) throw new Error("Required: --title <title>");
        await createInitiative(values.title);
        break;
      }

      case "initiative open": {
        const id = values.id ?? args[0];
        if (!id) throw new Error("Required: --id <initiative-id>");
        const initiative = await service.openInitiative(id);
        await print(
          () => JSON.stringify(initiative, null, 2),
          () =>
            `Opened the initiative ${initiative.id} (${oneLine(initiative.title)}).`,
        );
        break;
      }

      case "page scaffold": {
        const created = await service.scaffoldMissingTemplates(
          values.phase as PhaseId | undefined,
        );
        await print(
          () =>
            JSON.stringify(
              verbose
                ? { created }
                : { ok: true, createdSlugs: created.map((p) => p.slug) },
              null,
              2,
            ),
          async () => {
            const changed = await drifted();
            return cliList(view, {
              entries: created.map((p) =>
                verbose
                  ? pageText(p, changed, true)
                  : `page:${p.slug}  revision: ${computePageRevision(p)}`,
              ),
              what: "Created pages",
              empty: "No page was missing, so none was created.",
              more: () =>
                "The others were created as well. `atelier page list` names them.",
            });
          },
        );
        break;
      }

      case "outline": {
        const outline = await service.getOutline();
        await print(
          () => JSON.stringify(outline),
          async () =>
            outlineText(outline, await drifted(), {
              phase: values.phase,
              from: view.from,
              limit: view.limit,
              more: onCommandLine("For only one phase, add --phase."),
              driftedRest: ", which `atelier drift` lists",
              ...(view.limit === NO_LIMIT
                ? { driftedShown: Number.POSITIVE_INFINITY }
                : {}),
            }),
        );
        break;
      }

      case "artifact get": {
        const targetId = args[0];
        if (!targetId) throw new Error("Usage: atelier artifact get <id>");
        const ctx = await service.getContextFor(targetId);
        await print(
          () => JSON.stringify(ctx, null, 2),
          () =>
            artifactContextText(
              targetId.includes(":") ? targetId : `page:${targetId}`,
              ctx,
              view,
            ),
        );
        break;
      }

      case "initiative get": {
        const snap = await service.getSnapshot();
        await print(
          () => JSON.stringify(snap, null, 2),
          () => initiativeText(snap),
        );
        break;
      }

      case "page list": {
        const pages = await service.listPages(values.phase);
        await print(
          () =>
            JSON.stringify(
              verbose
                ? pages
                : pages.map((p) => ({
                    slug: p.slug,
                    phase: p.phase,
                    pageType: p.pageType,
                    ...(p.playbook ? { playbook: p.playbook } : {}),
                    order: p.order,
                    ...(p.parentSlug ? { parentSlug: p.parentSlug } : {}),
                    title: p.title,
                    summary: p.summary,
                  })),
              null,
              2,
            ),
          async () =>
            pageListText(pages, {
              phase: values.phase,
              drifted: await drifted(),
              complete: verbose,
              view,
            }),
        );
        break;
      }

      case "page get": {
        const slug = args[0] ?? values.slug;
        if (!slug) throw new Error("Usage: atelier page get <slug>");
        const page = await service.getPage(slug);
        if (!page) {
          throw new Error(
            `Page "${slug}" not found. \`atelier outline\` lists the pages.`,
          );
        }
        await print(
          () =>
            JSON.stringify(
              values["no-guidance"] ? { ...page, guidance: undefined } : page,
              null,
              2,
            ),
          async () => pageText(page, await drifted(), !values["no-guidance"]),
        );
        break;
      }

      case "page upsert": {
        if (!values.slug || !values.phase || !values.title) {
          throw new Error("Required: --slug, --phase, --title");
        }
        const page = await service.upsertPage({
          slug: values.slug,
          phase: values.phase,
          ...(values.type ? { pageType: values.type as PageType } : {}),
          ...(values.order !== undefined
            ? { order: Number(values.order) }
            : {}),
          ...(values.parent !== undefined
            ? { parentSlug: values.parent || null }
            : {}),
          ...(values["depends-on"] !== undefined
            ? {
                dependsOn: values["depends-on"]
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean),
              }
            : {}),
          title: values.title,
          summary: values.summary ?? "",
          body: values.body ?? "",
          ...(ifRevision !== undefined ? { ifRevision } : {}),
        });
        await print(
          () =>
            verbose
              ? JSON.stringify(page, null, 2)
              : JSON.stringify({
                  ok: true,
                  slug: page.slug,
                  phase: page.phase,
                  updatedAt: page.updatedAt,
                  revision: page.revision,
                }),
          async () =>
            [
              `Saved page:${page.slug}. revision: ${page.revision}`,
              ...(verbose ? [pageText(page, await drifted(), true)] : []),
            ].join("\n"),
        );
        break;
      }

      case "page patch": {
        const slug = args[0] ?? values.slug;
        if (!slug) {
          throw new Error(
            "Usage: atelier page patch <slug> (--find <old> --replace <new> | --section <h> --replace <text> | --json <hunks>)",
          );
        }
        let hunks: MarkdownPatchHunk[];
        if (values.json) {
          const parsed = await readJsonArg(values.json);
          if (!Array.isArray(parsed)) {
            throw new Error(
              "--json for page patch must be an array of patch hunks.",
            );
          }
          hunks = parsed as MarkdownPatchHunk[];
        } else if (values.section) {
          hunks = [
            {
              section: values.section,
              ...(values.append
                ? { append: values.replace ?? "" }
                : { body: values.replace ?? "" }),
            },
          ];
        } else if (values.find !== undefined) {
          hunks = [{ find: values.find, replace: values.replace ?? "" }];
        } else {
          throw new Error("Provide --json, --section, or --find/--replace.");
        }
        const res = await service.patchPage(
          slug,
          hunks,
          ifRevision !== undefined ? { ifRevision } : {},
        );
        await print(
          () =>
            verbose
              ? JSON.stringify(res, null, 2)
              : JSON.stringify({
                  ok: true,
                  slug: res.page.slug,
                  applied: res.applied,
                  updatedAt: res.page.updatedAt,
                  revision: res.page.revision,
                }),
          async () =>
            [
              `Saved page:${res.page.slug}. revision: ${res.page.revision}. Edits applied: ${res.applied}`,
              ...(verbose ? [pageText(res.page, await drifted(), true)] : []),
            ].join("\n"),
        );
        break;
      }

      case "page delete": {
        const slug = values.slug ?? args[0];
        if (!slug) throw new Error("Required: --slug <slug>");
        await service.deletePage(slug);
        await print(
          () => JSON.stringify({ ok: true, slug }),
          () => `Deleted page:${slug}.`,
        );
        break;
      }

      case "operation list": {
        const operations = service.playbookRegistry
          .coreOperations()
          .map(({ name, description }) => ({ name, description }));
        await print(
          () => JSON.stringify(operations, null, 2),
          () => namedText(operations, "Operations of Core", view),
        );
        break;
      }

      // It describes an input and a result as JSON Schema, so it is always JSON.
      case "operation describe": {
        console.log(
          JSON.stringify(describeOperation(coreOperation(args[0])), null, 2),
        );
        break;
      }

      case "operation run": {
        const operation = coreOperation(args[0]);
        if (!values.json) throw new Error("Required: --json <path-or-json>");
        const result = await service.runOperation(
          operation.name,
          await readJsonArg(values.json),
        );
        const output = operationOutput(operation, result, {
          json: asJson,
          view,
        });
        if (output.error) console.error(output.text);
        else console.log(output.text);
        if (output.failed) process.exitCode = 1;
        break;
      }

      case "role list":
      case "role tools":
      case "role set-tools": {
        console.log(
          await runRoleCommand({
            service,
            action,
            args,
            enable: values.enable,
            disable: values.disable,
            json: asJson,
            view,
          }),
        );
        break;
      }

      case "agent list": {
        console.log(await listExternalAgentsText(service, asJson, view));
        break;
      }

      case "iteration close": {
        const { keep = [], add = [] } = values;
        const iteration = await service.closeIteration(
          values.summary,
          keep.length + add.length > 0
            ? suggestIteration(await service.getSnapshot(), { keep, add })
            : undefined,
        );
        await print(
          () =>
            verbose
              ? JSON.stringify(iteration, null, 2)
              : JSON.stringify({
                  ok: true,
                  id: iteration.id,
                  number: iteration.number,
                  closedAt: iteration.closedAt,
                  summary: iteration.summary,
                }),
          () => closedIterationText(iteration, verbose),
        );
        break;
      }

      case "iteration list": {
        const list = await service.listIterations();
        await print(
          () =>
            JSON.stringify(
              verbose
                ? list
                : list.map((it) => ({
                    id: it.id,
                    number: it.number,
                    closedAt: it.closedAt,
                    summary: it.summary,
                    phases: Object.keys(it.pagesByPhase),
                  })),
              null,
              2,
            ),
          () => iterationsText(list, verbose, view),
        );
        break;
      }

      case "impact get": {
        const snap = await service.getSnapshot();
        await print(
          () => JSON.stringify(snap.impact, null, 2),
          () => impactText(snap.impact, view),
        );
        break;
      }

      case "impact save": {
        if (!values.json) throw new Error("Required: --json <path-or-json>");
        const data = parseImpact(await readJsonArg(values.json));
        const saved = await service.saveImpact(data);
        const { impact } = await service.getSnapshot();
        await print(
          () =>
            verbose
              ? JSON.stringify(impact, null, 2)
              : JSON.stringify({
                  ok: true,
                  outcome: impact.outcome,
                  metCount: impact.metCount,
                  evaluatedCount: impact.evaluatedCount,
                  updatedAt: saved.updatedAt,
                }),
          () =>
            verbose
              ? impactText(impact, view)
              : `Saved Atelier Impact. outcome: ${impact.outcome}. Measures met: ${impact.metCount} of ${impact.evaluatedCount}.`,
        );
        break;
      }

      case "drift": {
        const { drift } = await service.getSnapshot();
        const all = Boolean(values.all) || verbose;
        await print(
          () =>
            all
              ? JSON.stringify(drift, null, 2)
              : JSON.stringify({
                  driftedCount: drift.driftedCount,
                  upToDateCount: drift.upToDateCount,
                  drifted: drift.nodes
                    .filter((n) => n.drifted)
                    .map((n) => ({
                      id: n.id,
                      phase: n.phase,
                      label: n.label,
                      reasons: n.driftReasons.map((r) => r.upstreamId),
                    })),
                }),
          () => driftText(drift, all, view),
        );
        break;
      }

      case "reconcile": {
        const ids =
          values.id !== undefined
            ? parseNonEmptyList(values.id, "--id")
            : args.length > 0
              ? args
              : undefined;
        const result = await service.markArtifactsReconciled(ids);
        await print(
          () => JSON.stringify({ ok: true, ...result }),
          () =>
            [
              cliList(view, {
                entries: result.reconciled,
                what: "Reconciled",
                empty: "Nothing had to be reconciled.",
                more: () =>
                  "The others were reconciled as well. `atelier drift` shows what is still drifted.",
              }),
              `Drifted: ${result.driftedCount}. Up to date: ${result.upToDateCount}.`,
            ].join("\n"),
        );
        break;
      }

      case "validate": {
        const report = await service.validateInitiative();
        const failed =
          !report.valid ||
          Boolean(values.strict && report.summary.warningCount > 0);
        await print(
          () => JSON.stringify(report, null, 2),
          () => validationText(report, failed, view),
        );
        if (failed) process.exitCode = 1;
        break;
      }

      case "search": {
        const query = args.join(" ").trim();
        const docs = scanDocsExplorer(workspaceDir);
        const filter: SearchScopeFilter = {
          scope:
            (values.scope as SearchScopeFilter["scope"] | undefined) ?? "all",
          ...(values.path ? { pathPrefix: values.path } : {}),
          ...(values.phase ? { phase: values.phase } : {}),
          ...(values.page ? { pageSlug: values.page } : {}),
          ...(values.tree ? { subtreeSlug: values.tree } : {}),
          ...(values.collection ? { collection: values.collection } : {}),
          ...(values.kind !== undefined
            ? {
                kinds: parseNonEmptyList(
                  values.kind,
                  "--kind",
                ) as SearchRecordKind[],
              }
            : {}),
          ...(values.limit ? { limit: Number(values.limit) } : {}),
        };
        /** As many as the index gives without a limit of its own. */
        const count = view.limit === NO_LIMIT ? Infinity : filter.limit;
        if (asJson) {
          const { hits } = await service.search(
            query,
            { ...filter, ...(count === Infinity ? { limit: count } : {}) },
            docs,
          );
          console.log(
            JSON.stringify(
              { query, count: hits.length, filter, hits },
              null,
              2,
            ),
          );
          break;
        }
        // All of them, to say how many there are.
        const { hits } = await service.search(
          query,
          { ...filter, limit: Infinity },
          docs,
        );
        const { records } = await service.getSnapshot();
        console.log(
          searchText(
            query,
            searchedHits(hits, records, await service.listCollections()),
            {
              from: view.from,
              count: count ?? SEARCH_COUNT,
              limit: view.limit,
              more: onCommandLine(
                "For fewer, add --collection, --page, or more words.",
              ),
            },
          ),
        );
        break;
      }

      case "export": {
        if (!values.out) throw new Error("Required: --out <dir>");
        const outDir = resolve(values.out);
        await exportStaticSite({ service, workspaceDir, outDir });
        await print(
          () => JSON.stringify({ ok: true, outDir }),
          () => `Exported to ${outDir}.`,
        );
        break;
      }

      default:
        throw unknownCommand([name]);
    }
  }
}

// Standalone CLI executable entrypoint lives in src/bin.ts so src/cli.ts stays 100% Core-pure.

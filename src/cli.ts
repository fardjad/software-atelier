#!/usr/bin/env bun
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runAgentsCommand } from "./application/agents-command.ts";
import {
  AtelierService,
  LISTENING_TTL_MS,
} from "./application/atelier-service.ts";
import {
  InitiativeIdError,
  InitiativeNotFoundError,
  NoInitiativeError,
} from "./application/initiative-errors.ts";
import { PlaybookRegistry } from "./application/playbook-registry.ts";
import {
  findSource,
  overviewText,
  relatedSources,
  resultText,
} from "./application/source-overview.ts";
import { getEmbeddedAssets } from "./embedded-assets.ts";
import { GitChangeTracker } from "./infrastructure/changes/git-change-tracker.ts";
import { scanDocsExplorer } from "./infrastructure/docs/filesystem-docs-scanner.ts";
import { InMemoryEventBus } from "./infrastructure/events/in-memory-event-bus.ts";
import {
  extensionFilesVersion,
  isAbandoned,
  restartProcess,
} from "./infrastructure/extensions/restart-on-fix.ts";
import { buildStandaloneExtensions } from "./infrastructure/extensions/standalone-extension-builder.ts";
import {
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "./infrastructure/extensions/workspace-extensions.ts";
import { FilesystemRepository } from "./infrastructure/persistence/filesystem-repository.ts";
import { MermaidDiagramValidator } from "./infrastructure/validation/mermaid-diagram-validator.ts";
import { startAtelierServer } from "./infrastructure/web/server.ts";
import {
  type ExternalAgent,
  type MarkdownPatchHunk,
  type Operation,
  type PageType,
  type PhaseId,
  type PlaybookBundle,
  type RecordRef,
  type SearchRecordKind,
  type SearchScopeFilter,
  type SignalTarget,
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
    formatOperations(registry.operations()),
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

function formatOperations(operations: readonly Operation[]): string | null {
  if (operations.length === 0) return null;
  return [
    "## Operations",
    "",
    "An operation does in one call what otherwise takes several. If it reports a conflict, it changed nothing. Read what the conflict is about, correct the input, and run it again.",
    "",
    "- Show the input and the result with `atelier operation describe <name>`.",
    "- Run it with `atelier operation run <name> --json <path-or-json>`.",
    "",
    "| Operation | What it does |",
    "| --- | --- |",
    ...operations.map((op) => `| \`${op.name}\` | ${op.description} |`),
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

function buildRearmListenerCommand(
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
    throw new Error("--lease must be a positive number of minutes.");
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

/** Commands that concern the whole workspace instead of one initiative. */
const DEFAULT_PORT = 4173;

const WORKSPACE_COMMANDS: ReadonlySet<string> = new Set([
  "serve",
  "init",
  "finish",
  "renew",
  "release",
  "list-playbooks",
  "list-initiatives",
  "new-initiative",
  "use-initiative",
]);

export interface RunCliOptions {
  readonly playbooks?: readonly PlaybookBundle[];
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
    console.log(`atelier — Core human-agent workspace & signaling CLI

Usage: atelier <command> [options]

Core Commands:
  serve [--workspace <dir>] [--port <n>] [--self-dev]
  listen --agent <id> --initiative <id> [--name <text>] [--role <role>]... [--target workspace|self-dev] [--once]
         [--lease <minutes>] [--workspace <dir>]
    --agent: who listens, such as claude-code. The user can choose this agent for a task.
    --initiative: the agent only gets work of this one.
    --name: what the user sees. Without it, that is the id.
    --role: a role that the agent takes, such as reviewer. Without it, the agent takes all of them.
  finish <task-id>... --claim <claim-id> --as done|failed|skipped --summary <text> [--next <text>]
         [--check <number>=passed|failed|not-run[: <note>]]... [--about <step-id>]... [--workspace <dir>]
    --next: what the agent that continues should know. Atelier lists the changed files itself.
    --check: the result of one of the \`checks\` of the task. One that you leave out counts as not run.
    --about: with failed, an earlier step that has to be done again because of what you found.
  finish <task-id>... --claim <claim-id> --waits-for <collection>/<id>... [--summary <text>] [--workspace <dir>]
  overview [<step-id>] [--format json] [--workspace <dir>]
  result <step-id> [--changes [--file <path, page:<slug>, or record:<collection>:<id>>]] [--workspace <dir>]
  ack <signal-id> --summary <text> [--claim <claim-id>] [--verbose] [--workspace <dir>]
  renew <signal-id> --claim <claim-id> [--lease <minutes>] [--workspace <dir>]
  release <signal-id> [--claim <claim-id>] [--workspace <dir>]
  init --title <t> [--id <initiative-id>] [--goal <g>] [--playbook <id>] [--workspace <dir>]
  update-config [--title <t>] [--goal <g>] [--phases p1,p2] [--workspace <dir>]
  list-playbooks [--workspace <dir>]
  list-templates [--workspace <dir>]
  list-initiatives [--workspace <dir>]
  new-initiative --title <t> [--id <initiative-id>] [--goal <g>] [--playbook <id>] [--workspace <dir>]
  use-initiative --id <initiative-id> [--workspace <dir>]
  scaffold-docs [--phase <p>] [--workspace <dir>]

Pages (Core):
  outline [--workspace <dir>]
  context --for <artifact-id> [--workspace <dir>]
  list-pages [--phase <p>] [--workspace <dir>]
  get-page <slug> [--no-guidance] [--workspace <dir>]
  upsert-page --slug <s> --phase <p> --title <t> [--type <page type>] [--order <n>] [--parent <slug>] [--depends-on a,b] --summary <s> --body <b> [--if-revision <rev>] [--verbose]
  patch-page <slug> [--section <heading> --replace <text> | --find <old> --replace <new> | --json <hunks>] [--if-revision <rev>] [--verbose]
  delete-page --slug <s> [--workspace <dir>]

Records (Uniform Playbook Collection Primitive):
  record list --collection <name> [--phase <p>] [--workspace <dir>]
  record get <id> --collection <name> [--workspace <dir>]
  record upsert --collection <name> [--id <id>] --json <path-or-json> [--if-revision <rev>] [--verbose] [--workspace <dir>]
  record delete <id> --collection <name> [--workspace <dir>]

Operations:
  operation list [--workspace <dir>]
  operation describe <name> [--workspace <dir>]
  operation run <name> --json <path-or-json> [--workspace <dir>]

Built-in agents:
  controller --initiative <id> [--port <n>]
    Runs the agents of one initiative until you press Ctrl+C. The web app has to run on this port.
  agents list [--format json] [--workspace <dir>]
  agents tools [<role>,...|all] [--format json] [--workspace <dir>]
  agents set-tools <role>,...|all [--disable <name>,...] [--enable <name>,...] [--format json] [--workspace <dir>]
    Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>. A * matches anything. --disable applies first.

Archive, Impact, Alignment & Search (Core):
  archive close [--summary <text>] [--workspace <dir>]
  list-iterations [--workspace <dir>]
  impact-report [--workspace <dir>]
  save-impact-report --json <path-or-json> [--verbose] [--workspace <dir>]
  drift [--all] [--workspace <dir>]
  reconcile [--id id1,id2] [--verbose] [--workspace <dir>]
  validate [--strict] [--format json] [--workspace <dir>]
  search <query> [--scope all|docs|workspace] [--path <prefix>] [--phase <p>] [--page <slug>] [--tree <slug>] [--collection <name>] [--kind <csv>] [--limit <n>] [--format json|text]
  snapshot [--workspace <dir>]
  export-static --out <dir> [--workspace <dir>]

Options:
  --initiative <id>   Read or change this initiative instead of the open one
  --skill             Print the instructions for agents, including extensions with --workspace
  --version, -V       Print version and exit
  --help, -h          Show this help
`);
    return;
  }

  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      workspace: { type: "string", short: "w" },
      initiative: { type: "string" },
      port: { type: "string", short: "p" },
      "self-dev": { type: "boolean", default: false },
      strict: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      verbose: { type: "boolean", default: false },
      "no-guidance": { type: "boolean", default: false },
      format: { type: "string" },
      target: { type: "string" },
      once: { type: "boolean", default: false },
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
      lease: { type: "string" },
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
      body: { type: "string" },
      id: { type: "string" },
      collection: { type: "string", short: "c" },
      json: { type: "string" },
      for: { type: "string" },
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
  });

  if (command === "controller") {
    if (!values.initiative || positionals.length > 0) {
      throw new Error(
        "Usage: atelier controller --initiative <id> [--port <n>]",
      );
    }
    // Loaded only here, because nothing else needs it.
    const { runController } = await import(
      "./infrastructure/agents/controller-command.ts"
    );
    await runController({
      initiativeId: values.initiative,
      url: `http://localhost:${values.port ?? DEFAULT_PORT}`,
    });
    return;
  }

  const workspaceDir = resolveWorkspaceDir(values.workspace);
  const verbose = Boolean(values.verbose);
  const ifRevision = values["if-revision"];
  const repo = new FilesystemRepository(workspaceDir, playbooks);
  const events = new InMemoryEventBus();
  const service = new AtelierService(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: command === "serve" ? "browser" : "cli",
    changes: new GitChangeTracker(workspaceDir, repo),
  });

  const extensions = await loadWorkspaceExtensions(workspaceDir);
  registerExtensionPlaybooks(service, extensions);
  await service.checkVersions();

  // A listener waits if its initiative is not here, so it looks for it by itself.
  if (values.initiative === undefined || command === "listen") return execute();
  if (command && WORKSPACE_COMMANDS.has(command)) {
    throw new Error(`"${command}" does not take --initiative.`);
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
    console.log(JSON.stringify(initiative, null, 2));
  }

  async function execute(): Promise<void> {
    switch (command) {
      case "serve": {
        const port = Number(values.port ?? DEFAULT_PORT);
        const selfDev = Boolean(values["self-dev"]);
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

      case "listen": {
        const target = values.target as SignalTarget | undefined;
        const once = Boolean(values.once);
        const claimForMs = parseClaimForMs(values.lease);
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
                ack: `atelier ack ${claimed.signal.id} --claim ${claimed.claimId} --summary "..."`,
                renew: `atelier renew ${claimed.signal.id} --claim ${claimed.claimId}`,
                rearm: buildRearmListenerCommand(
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

      case "ack": {
        const id = positionals[0];
        if (!id || !values.summary) {
          throw new Error("Usage: atelier ack <signal-id> --summary <text>");
        }
        const agent = values.claim && (await service.stayForNext(values.claim));
        const completed = await service.finishSignal(
          id,
          values.summary,
          values.claim,
        );
        const rearm = buildRearmListenerCommand(
          values.workspace,
          undefined,
          agent || undefined,
          completed.initiativeId,
        );
        if (verbose) {
          console.log(
            JSON.stringify({ ...completed, nextStep: { rearm } }, null, 2),
          );
        } else {
          console.log(
            JSON.stringify({
              ok: true,
              id: completed.id,
              status: completed.status,
              rearm,
            }),
          );
        }
        break;
      }

      case "finish": {
        const awaited = (values["waits-for"] ?? []).map(parseRecordRef);
        const result = awaited.length > 0 ? "waiting" : values.as;
        if (
          positionals.length === 0 ||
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
          taskIds: positionals,
          claimId: values.claim,
          result,
          ...(values.summary ? { summary: values.summary } : {}),
          ...(values.next ? { next: values.next } : {}),
          ...(values.check ? { checks: values.check.map(parseCheck) } : {}),
          ...(values.about ? { about: values.about } : {}),
          ...waitingFor(awaited),
        });
        console.log(
          JSON.stringify({
            ok: true,
            ...outcome,
            ...(outcome.answer
              ? {
                  note: "This is already settled, so nothing waits for it. Continue with the answer.",
                }
              : {}),
            ...(outcome.remaining.length === 0
              ? {
                  rearm: buildRearmListenerCommand(
                    values.workspace,
                    undefined,
                    agent,
                  ),
                }
              : {}),
          }),
        );
        break;
      }

      case "overview": {
        const sources = await service.listSourceOverview();
        const id = positionals[0];
        const shown = id
          ? relatedSources(findSource(sources, id), sources)
          : sources;
        console.log(
          values.format === "json"
            ? JSON.stringify(shown, null, 2)
            : overviewText(shown) ||
                (id ? `Nothing is related to "${id}".` : "There are no steps."),
        );
        break;
      }

      case "result": {
        const id = positionals[0];
        if (!id || (values.file && !values.changes)) {
          throw new Error(
            "Usage: atelier result <step-id> [--changes [--file <path, page:<slug>, or record:<collection>:<id>>]]",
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

      case "renew": {
        const id = positionals[0];
        if (!id || !values.claim) {
          throw new Error(
            "Usage: atelier renew <signal-id> --claim <claim-id>",
          );
        }
        const renewed = await service.renewSignalClaim(
          id,
          values.claim,
          parseClaimForMs(values.lease),
        );
        console.log(
          JSON.stringify({
            ok: true,
            id: renewed.id,
            claimExpiresAt: renewed.claimExpiresAt,
          }),
        );
        break;
      }

      case "release": {
        const id = positionals[0];
        if (!id) throw new Error("Usage: atelier release <signal-id>");
        const released = await service.releaseSignal(id, values.claim);
        console.log(
          JSON.stringify({
            ok: true,
            id: released.id,
            status: released.status,
          }),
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
            `This workspace has an initiative already: "${first.id}" (${first.title}). Nothing was changed. To create another one, use atelier new-initiative --title "<title>".`,
          );
        }
        await createInitiative(title);
        break;
      }

      case "update-config": {
        const initiative = await service.updateInitiative({
          ...(values.title ? { title: values.title } : {}),
          ...(values.goal ? { goal: values.goal } : {}),
          ...(values.phases
            ? {
                enabledPhases: values.phases
                  .split(",")
                  .map((p) => p.trim())
                  .filter(Boolean),
              }
            : {}),
        });
        console.log(JSON.stringify(initiative, null, 2));
        break;
      }

      case "list-playbooks": {
        const list = await service.listPlaybooks();
        console.log(JSON.stringify({ playbooks: list }, null, 2));
        break;
      }

      case "list-templates": {
        const list = await service.listTemplates();
        console.log(JSON.stringify({ templates: list }, null, 2));
        break;
      }

      case "list-initiatives": {
        const initiatives = await service.listInitiatives();
        const refusedInitiatives = await service.listRefusedInitiatives();
        console.log(
          JSON.stringify(
            {
              initiatives,
              ...(refusedInitiatives.length > 0 ? { refusedInitiatives } : {}),
            },
            null,
            2,
          ),
        );
        break;
      }

      case "new-initiative": {
        if (!values.title) throw new Error("Required: --title <title>");
        await createInitiative(values.title);
        break;
      }

      case "use-initiative": {
        const id = values.id ?? positionals[0];
        if (!id) throw new Error("Required: --id <initiative-id>");
        const initiative = await service.openInitiative(id);
        console.log(JSON.stringify(initiative, null, 2));
        break;
      }

      case "scaffold-docs": {
        const created = await service.scaffoldMissingTemplates(
          values.phase as PhaseId | undefined,
        );
        console.log(
          JSON.stringify(
            verbose
              ? { created }
              : { ok: true, createdSlugs: created.map((p) => p.slug) },
            null,
            2,
          ),
        );
        break;
      }

      case "outline": {
        const outline = await service.getOutline();
        console.log(JSON.stringify(outline));
        break;
      }

      case "context": {
        const targetId = values.for ?? positionals[0];
        if (!targetId) throw new Error("Required: --for <artifact-id>");
        const ctx = await service.getContextFor(targetId);
        console.log(JSON.stringify(ctx, null, 2));
        break;
      }

      case "snapshot": {
        const snap = await service.getSnapshot();
        console.log(JSON.stringify(snap, null, 2));
        break;
      }

      case "list-pages": {
        const pages = await service.listPages(values.phase);
        const compact = pages.map((p) => ({
          slug: p.slug,
          phase: p.phase,
          pageType: p.pageType,
          order: p.order,
          ...(p.parentSlug ? { parentSlug: p.parentSlug } : {}),
          title: p.title,
          summary: p.summary,
        }));
        console.log(JSON.stringify(verbose ? pages : compact, null, 2));
        break;
      }

      case "get-page": {
        const slug = positionals[0] ?? values.slug;
        if (!slug) throw new Error("Usage: atelier get-page <slug>");
        const page = await service.getPage(slug);
        if (!page) throw new Error(`Page "${slug}" not found`);
        const out = values["no-guidance"]
          ? { ...page, guidance: undefined }
          : page;
        console.log(JSON.stringify(out, null, 2));
        break;
      }

      case "upsert-page": {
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
          ...(values["depends-on"]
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
        if (verbose) {
          console.log(JSON.stringify(page, null, 2));
        } else {
          console.log(
            JSON.stringify({
              ok: true,
              slug: page.slug,
              phase: page.phase,
              updatedAt: page.updatedAt,
              revision: page.revision,
            }),
          );
        }
        break;
      }

      case "patch-page": {
        const slug = positionals[0] ?? values.slug;
        if (!slug) {
          throw new Error(
            "Usage: atelier patch-page <slug> (--find <old> --replace <new> | --section <h> --replace <text> | --json <hunks>)",
          );
        }
        let hunks: MarkdownPatchHunk[];
        if (values.json) {
          const parsed = await readJsonArg(values.json);
          if (!Array.isArray(parsed)) {
            throw new Error(
              "--json for patch-page must be an array of patch hunks.",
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
        if (verbose) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          console.log(
            JSON.stringify({
              ok: true,
              slug: res.page.slug,
              applied: res.applied,
              updatedAt: res.page.updatedAt,
              revision: res.page.revision,
            }),
          );
        }
        break;
      }

      case "delete-page": {
        const slug = values.slug ?? positionals[0];
        if (!slug) throw new Error("Required: --slug <slug>");
        await service.deletePage(slug);
        console.log(JSON.stringify({ ok: true, slug }));
        break;
      }

      case "record": {
        const sub = positionals[0];
        const collection = values.collection;
        if (!sub || !collection) {
          throw new Error(
            "Usage: atelier record <list|get|upsert|delete> [id] --collection <name> [--json <data>]",
          );
        }
        switch (sub) {
          case "list": {
            const list = await service.listRecords(collection, values.phase);
            if (verbose) {
              console.log(JSON.stringify(list, null, 2));
            } else {
              console.log(
                JSON.stringify(
                  list.map((r) => ({
                    id: r.id,
                    collection: r.collection,
                    updatedAt: r.updatedAt,
                    revision: r.revision,
                    data: r.data,
                  })),
                  null,
                  2,
                ),
              );
            }
            break;
          }
          case "get": {
            const recId = positionals[1] ?? values.id;
            if (!recId) {
              throw new Error(
                "Usage: atelier record get <id> --collection <name>",
              );
            }
            const rec = await service.getRecord(collection, recId);
            if (!rec) {
              throw new Error(
                `Record "${recId}" not found in collection "${collection}"`,
              );
            }
            console.log(JSON.stringify(rec, null, 2));
            break;
          }
          case "upsert": {
            if (!values.json) {
              throw new Error("Required: --json <path-or-json>");
            }
            const raw = (await readJsonArg(values.json)) as Record<
              string,
              unknown
            >;
            const rec = await service.upsertRecord(
              collection,
              raw,
              values.id ?? positionals[1],
              ifRevision !== undefined ? { ifRevision } : {},
            );
            if (verbose) {
              console.log(JSON.stringify(rec, null, 2));
            } else {
              console.log(
                JSON.stringify({
                  ok: true,
                  collection: rec.collection,
                  id: rec.id,
                  updatedAt: rec.updatedAt,
                  revision: rec.revision,
                }),
              );
            }
            break;
          }
          case "delete": {
            const recId = positionals[1] ?? values.id;
            if (!recId) {
              throw new Error(
                "Usage: atelier record delete <id> --collection <name>",
              );
            }
            const res = await service.deleteRecord(collection, recId);
            console.log(
              JSON.stringify({ ok: true, collection, id: recId, ...res }),
            );
            break;
          }
          default:
            throw new Error(
              `Unknown record subcommand "${sub}". Expected list, get, upsert, or delete.`,
            );
        }
        break;
      }

      case "operation": {
        const [sub, name] = positionals;
        const usage =
          "Usage: atelier operation list | describe <name> | run <name> --json <path-or-json>";
        const operations = await service.listOperations();
        if (sub === "list") {
          console.log(
            JSON.stringify(
              operations.map((op) => ({
                name: op.name,
                description: op.description,
              })),
              null,
              2,
            ),
          );
          break;
        }
        if (!name) throw new Error(usage);
        if (sub === "describe") {
          const op = operations.find((o) => o.name === name);
          if (!op) throw new Error(`There is no operation named "${name}".`);
          const { run: _run, ...description } = op;
          console.log(JSON.stringify(description, null, 2));
          break;
        }
        if (sub !== "run" || !values.json) throw new Error(usage);
        const result = await service.runOperation(
          name,
          await readJsonArg(values.json),
        );
        const ok = result.conflicts.length === 0;
        console.log(JSON.stringify({ ok, ...result }));
        if (!ok) process.exitCode = 1;
        break;
      }

      case "agents": {
        console.log(
          await runAgentsCommand({
            service,
            args: positionals,
            enable: values.enable,
            disable: values.disable,
            json: values.format === "json",
          }),
        );
        break;
      }

      case "archive": {
        const sub = positionals[0] ?? "close";
        if (sub === "close") {
          const iter = await service.closeIteration(values.summary);
          if (verbose) {
            console.log(JSON.stringify(iter, null, 2));
          } else {
            console.log(
              JSON.stringify({
                ok: true,
                id: iter.id,
                number: iter.number,
                closedAt: iter.closedAt,
                summary: iter.summary,
              }),
            );
          }
          break;
        }
        if (sub === "list") {
          const list = await service.listIterations();
          console.log(JSON.stringify(list, null, 2));
          break;
        }
        throw new Error(
          `Unknown archive subcommand "${sub}". Expected close or list.`,
        );
      }

      case "list-iterations": {
        const list = await service.listIterations();
        console.log(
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
        );
        break;
      }

      case "impact-report": {
        const snap = await service.getSnapshot();
        console.log(JSON.stringify(snap.impact, null, 2));
        break;
      }

      case "save-impact-report": {
        if (!values.json) throw new Error("Required: --json <path-or-json>");
        const data = (await readJsonArg(values.json)) as Parameters<
          typeof service.saveImpact
        >[0];
        const saved = await service.saveImpact(data);
        const snap = await service.getSnapshot();
        if (verbose) {
          console.log(JSON.stringify(snap.impact, null, 2));
        } else {
          console.log(
            JSON.stringify({
              ok: true,
              verdict: snap.impact.outcome,
              metCount: snap.impact.metCount,
              evaluatedCount: snap.impact.evaluatedCount,
              updatedAt: saved.updatedAt,
            }),
          );
        }
        break;
      }

      case "drift": {
        const snap = await service.getSnapshot();
        if (values.all || verbose) {
          console.log(JSON.stringify(snap.drift, null, 2));
        } else {
          console.log(
            JSON.stringify({
              driftedCount: snap.drift.driftedCount,
              upToDateCount: snap.drift.upToDateCount,
              drifted: snap.drift.nodes
                .filter((n) => n.drifted)
                .map((n) => ({
                  id: n.id,
                  phase: n.phase,
                  label: n.label,
                  reasons: n.driftReasons.map((r) => r.upstreamId),
                })),
            }),
          );
        }
        break;
      }

      case "reconcile": {
        const ids = values.id
          ? values.id
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
          : positionals.length > 0
            ? positionals
            : undefined;
        const result = await service.markArtifactsReconciled(ids);
        console.log(JSON.stringify({ ok: true, ...result }));
        break;
      }

      case "validate": {
        const report = await service.validateInitiative();
        const failed =
          !report.valid || (values.strict && report.summary.warningCount > 0);
        if (values.format === "json" || failed) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(
            `Workspace valid: ${report.summary.pageCount} pages, ${report.summary.recordCount} records, ${report.summary.inlineMermaidCount} inline Mermaid blocks (${report.summary.errorCount} errors, ${report.summary.warningCount} warnings).`,
          );
        }
        if (failed) process.exit(1);
        break;
      }

      case "search": {
        const query = positionals.join(" ").trim();
        const docs = scanDocsExplorer(workspaceDir);
        const filter: SearchScopeFilter = {
          scope:
            (values.scope as SearchScopeFilter["scope"] | undefined) ?? "all",
          ...(values.path ? { pathPrefix: values.path } : {}),
          ...(values.phase ? { phase: values.phase } : {}),
          ...(values.page ? { pageSlug: values.page } : {}),
          ...(values.tree ? { subtreeSlug: values.tree } : {}),
          ...(values.collection ? { collection: values.collection } : {}),
          ...(values.kind
            ? {
                kinds: values.kind
                  .split(",")
                  .map((k) => k.trim())
                  .filter(Boolean) as SearchRecordKind[],
              }
            : {}),
          ...(values.limit ? { limit: Number(values.limit) } : {}),
        };
        const res = await service.search(query, filter, docs);
        console.log(
          JSON.stringify(
            {
              query,
              count: res.hits.length,
              filter,
              hits: res.hits,
            },
            null,
            2,
          ),
        );
        break;
      }

      case "export-static": {
        if (!values.out) throw new Error("Required: --out <dir>");
        const outDir = resolve(values.out);
        const snap = await service.getSnapshot();
        const docs = scanDocsExplorer(workspaceDir);
        const embedded = getEmbeddedAssets();
        const assetsDir = embedded
          ? null
          : (await Bun.file(
                join(PACKAGE_ROOT, "dist/client/client.js"),
              ).exists())
            ? join(PACKAGE_ROOT, "dist/client")
            : join(PACKAGE_ROOT, ".tmp");

        const { mkdir } = await import("node:fs/promises");
        await mkdir(join(outDir, "assets"), { recursive: true });

        const clientJs = embedded
          ? embedded.clientJs
          : await Bun.file(
              join(assetsDir ?? join(PACKAGE_ROOT, ".tmp"), "client.js"),
            ).text();
        const stylesCss = embedded
          ? embedded.stylesCss
          : await Bun.file(
              join(assetsDir ?? join(PACKAGE_ROOT, ".tmp"), "styles.css"),
            ).text();

        await Bun.write(join(outDir, "assets/client.js"), clientJs);
        if (embedded) {
          await Bun.write(
            join(outDir, "assets/client.js.map"),
            embedded.clientSourceMap,
          );
        } else {
          const sourceMap = Bun.file(
            join(assetsDir ?? join(PACKAGE_ROOT, ".tmp"), "client.js.map"),
          );
          if (await sourceMap.exists()) {
            await Bun.write(join(outDir, "assets/client.js.map"), sourceMap);
          }
        }
        await Bun.write(join(outDir, "assets/styles.css"), stylesCss);

        const extBundle = embedded
          ? await buildStandaloneExtensions({
              workspaceDir,
              tailwindThemeCss: embedded.tailwindThemeCss,
              tailwindUtilitiesCss: embedded.tailwindUtilitiesCss,
              production: true,
            }).catch(() => null)
          : null;
        const hasExt = Boolean(extBundle?.js);
        if (extBundle?.js) {
          await Bun.write(join(outDir, "assets/extensions.js"), extBundle.js);
        }
        if (extBundle?.css) {
          await Bun.write(join(outDir, "assets/extensions.css"), extBundle.css);
        }

        const staticPayload = JSON.stringify({
          readOnly: true,
          snapshot: snap,
          docs,
        }).replace(/</g, "\\u003c");

        const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="A read-only Software Atelier workspace for exploring project plans, decisions, and progress." />
    <title>${snap.initiative.title} — Software Atelier</title>
    <link rel="stylesheet" href="./assets/styles.css" />
    ${extBundle?.css ? '<link rel="stylesheet" href="./assets/extensions.css" />' : ""}
    <script>window.__ATELIER_STATIC__ = ${staticPayload};</script>
  </head>
  <body${hasExt ? ' data-extensions-url="./assets/extensions.js"' : ""}>
    <div id="root"></div>
    <script type="module" src="./assets/client.js"></script>
  </body>
</html>
`;
        await Bun.write(join(outDir, "index.html"), html);
        console.log(JSON.stringify({ ok: true, outDir }));
        break;
      }

      default:
        throw new Error(`Unknown command: ${command}`);
    }
  }
}

// Standalone CLI executable entrypoint lives in src/bin.ts so src/cli.ts stays 100% Core-pure.

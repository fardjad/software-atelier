/** The commands that do one thing with the workspace and exit. */
import { resolve } from "node:path";
import type { AtelierService } from "../../application/atelier-service.ts";
import {
  allOperationsOf,
  type Contributor,
  describeOperation,
} from "../../application/contributors.ts";
import { parseImpact } from "../../application/impact-input.ts";
import {
  InitiativeIdError,
  RecordIdError,
} from "../../application/initiative-errors.ts";
import {
  findOrigin,
  overviewLine,
  relatedOrigins,
  resultText,
} from "../../application/origin-overview.ts";
import {
  computePageRevision,
  type MarkdownPatchHunk,
  type Operation,
  oneLine,
  type PageType,
  type PhaseId,
  type RecordRef,
  type SearchRecordKind,
  type SearchScopeFilter,
  suggestIteration,
  type TaskResultKind,
  waitingFor,
} from "../../model/index.ts";
import { scanDocsExplorer } from "../adapters/docs/filesystem-docs-scanner.ts";
import { handOff } from "../adapters/handoff/cutover.ts";
import type { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import {
  driftedOf,
  outlineText,
  searchedHits,
  searchText,
} from "../shared/agent-text.ts";
import {
  listenAgainCommand,
  parseClaimForMs,
  unknownCommand,
} from "../shared/command-line.ts";
import type { Values } from "../shared/options.ts";
import { resultFieldsOf } from "../shared/result-fields.ts";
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
} from "./cli-text.ts";
import {
  operationOutput,
  runContributorCommand,
} from "./contributor-command.ts";
import { listExternalAgentsText, runRoleCommand } from "./role-command.ts";
import { exportStaticSite } from "./static-export.ts";

/** How many places of a search are shown, if nothing else is asked for. */
const SEARCH_COUNT = 40;

export interface CommandContext {
  readonly service: AtelierService;
  readonly repo: FilesystemRepository;
  readonly workspaceDir: string;
  /** The command, such as `page` of `page list`. */
  readonly command: string;
  /** Such as `list` of `page list`. */
  readonly action: string;
  /** What comes after the command. */
  readonly args: readonly string[];
  readonly values: Values;
}

function isTaskResultKind(value: string | undefined): value is TaskResultKind {
  return (
    value === "done" ||
    value === "failed" ||
    value === "skipped" ||
    value === "waiting"
  );
}

/** What the options of the result fields report. */
function resultFieldsIn(
  service: AtelierService,
  values: Values,
): { readonly resultFields?: Readonly<Record<string, unknown>> } {
  const given = resultFieldsOf(service.playbookRegistry.list()).flatMap(
    ({ name, option }) => {
      const typed = option && (values as Record<string, unknown>)[option.name];
      return option && typed
        ? [[name, option.parse(typed as readonly string[])] as const]
        : [];
    },
  );
  return given.length > 0 ? { resultFields: Object.fromEntries(given) } : {};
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

/** What the command line says about how to print. */
function outputOf({ values }: CommandContext) {
  const asJson = values.format === "json";
  const view = listView(values.from, values["no-limit"]);
  /** What a script gets, or else what a person or a model reads. */
  const print = async (
    json: () => string,
    text: () => string | Promise<string>,
  ) => console.log(asJson ? json() : await text());
  return { asJson, view, print };
}

/** Runs the command of a Playbook or an extension. */
export async function runContributor(
  context: CommandContext,
  contributor: Contributor,
): Promise<void> {
  const { service, command, args, values } = context;
  const { asJson, view } = outputOf(context);
  const verbose = Boolean(values.verbose);
  const ifRevision = values["if-revision"];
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
    readJson: async () => (json === undefined ? undefined : readJsonArg(json)),
  }).catch((err: unknown) => {
    if (!(err instanceof RecordIdError)) throw err;
    throw new Error(`${err.message} Set it with --id.`);
  });
  if (!result) throw unknownCommand([command, ...args.slice(0, 2)]);
  if (result.error) console.error(result.text);
  else console.log(result.text);
  if (result.failed) process.exitCode = 1;
}

/** Runs a command of Core. `name` is the command with its action, such as `page list`. */
export async function runCommand(
  name: string,
  context: CommandContext,
): Promise<void> {
  const { service, repo, workspaceDir, action, args, values } = context;
  const { asJson, view, print } = outputOf(context);
  const verbose = Boolean(values.verbose);
  const ifRevision = values["if-revision"];

  const drifted = async () => driftedOf((await service.getSnapshot()).drift);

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

  switch (name) {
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
          "Usage: atelier finish <task-id>... --claim <claim-id> (--as done|failed|skipped --summary <text> [--next <text>] [--<result field>]... [--about <origin-id>]... | --waits-for <collection>/<id>...)",
        );
      }
      const agent = await service.stayForNext(values.claim);
      const outcome = await service.finishTasks({
        taskIds: args,
        claimId: values.claim,
        result,
        ...(values.summary ? { summary: values.summary } : {}),
        ...(values.next ? { next: values.next } : {}),
        ...resultFieldsIn(service, values),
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
      const origins = await service.listOriginOverview();
      const id = args[0];
      const shown = id
        ? relatedOrigins(findOrigin(origins, id), origins)
        : origins;
      await print(
        () => JSON.stringify(shown, null, 2),
        () =>
          cliList(view, {
            entries: shown.map(overviewLine),
            what: "Origins",
            empty: id
              ? `Nothing is related to "${id}".`
              : "There are no origins.",
            more: onCommandLine("For only what is related, name an origin."),
          }),
      );
      break;
    }

    case "result get": {
      const id = args[0];
      if (!id || (values.file && !values.changes)) {
        throw new Error(
          "Usage: atelier result get <origin-id> [--changes [--file <path, page:<slug>, or record:<collection>:<id>>]]",
        );
      }
      const origin = findOrigin(await service.listOriginOverview(), id);
      if (!values.changes) {
        console.log(resultText(origin));
        break;
      }
      const changes = await service.readOriginChanges(origin, values.file);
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
              ...(refusedInitiatives.length > 0 ? { refusedInitiatives } : {}),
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
        ...(values.order !== undefined ? { order: Number(values.order) } : {}),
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
          JSON.stringify({ query, count: hits.length, filter, hits }, null, 2),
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

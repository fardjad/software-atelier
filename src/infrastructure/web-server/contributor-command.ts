/**
 * A command provided by a Playbook or extension.
 * It reaches everything that the Playbook or the extension registered.
 */

import {
  allOperationsOf,
  CONTRIBUTOR_COMMANDS,
  type Contributor,
  collectionIn,
  describeOperation,
  describePhases,
} from "../../application/extending/index.ts";
import {
  computeRecordRevision,
  type Need,
  type Operation,
  type OperationResult,
  operationText,
} from "../../model/index.ts";
import {
  driftedOf,
  recordContains,
  recordLines,
  recordsText,
} from "../shared/agent-text.ts";
import type { UseCases } from "../shared/atelier.ts";
import {
  cliList,
  completeRecord,
  type ListView,
  limitedText,
  namedText,
  onCommandLine,
  templatesText,
} from "./cli-text.ts";
import { needOfContributorCommand } from "./needs.ts";

export interface ContributorCommandInput {
  readonly useCases: UseCases;
  readonly contributor: Contributor;
  /** Everything after the id of the Playbook or the extension. */
  readonly args: readonly string[];
  readonly help: boolean;
  readonly id: string | undefined;
  readonly phase: string | undefined;
  readonly ifRevision: string | undefined;
  readonly verbose: boolean;
  /** With `--format json`. */
  readonly json: boolean;
  readonly view: ListView;
  /** Only records that contain this text. */
  readonly match: string | undefined;
  /** What `--json` has, or undefined without it. */
  readonly readJson: () => Promise<unknown>;
}

export interface CommandOutput {
  readonly text: string;
  readonly failed?: boolean;
  /** For the error output. */
  readonly error?: boolean;
}

const pretty = (value: unknown): CommandOutput => ({
  text: JSON.stringify(value, null, 2),
});
const short = (value: unknown): CommandOutput => ({
  text: JSON.stringify(value),
});

/** What a command of a Playbook or an extension needs. Anything unknown only gets a message. */
export function needOfContributor(
  { loadPlaybooks: { registry } }: Pick<UseCases, "loadPlaybooks">,
  contributor: Contributor,
  [first = "", second]: readonly string[],
  help: boolean,
): Need {
  if (help) return "read";
  const operation = allOperationsOf(contributor).find((o) => o.name === first);
  return operation
    ? registry.needOf({ ...operation, playbook: contributor.id })
    : (needOfContributorCommand(`${first} ${second}`) ?? "read");
}

/** Null if there is no such command. */
export async function runContributorCommand(
  input: ContributorCommandInput,
): Promise<CommandOutput | null> {
  const { useCases, contributor, args } = input;
  const [first, second] = args;
  const operation = allOperationsOf(contributor).find((o) => o.name === first);
  // What describes an input or a result stays JSON.
  if (operation && input.help) return pretty(describeOperation(operation));
  if (first === undefined || input.help) {
    return { text: contributorHelp(contributor) };
  }

  if (operation) {
    if (args.length > 1) return null;
    const { required } = operation.input;
    const needsInput = Array.isArray(required) && required.length > 0;
    const data = (await input.readJson()) ?? (needsInput ? undefined : {});
    if (data === undefined) {
      throw new Error(
        `Usage: atelier ${contributor.id} ${first} --json <path-or-json>. Add --help to see its input.`,
      );
    }
    if (!contributor.operationsForAll.includes(operation)) {
      await useCases.listContributions.checkContributor(contributor);
    }
    const result = await useCases.runOperation.runOperation(first, data);
    return operationOutput(operation, result, input);
  }

  const actions: readonly string[] = Object.hasOwn(CONTRIBUTOR_COMMANDS, first)
    ? CONTRIBUTOR_COMMANDS[first as keyof typeof CONTRIBUTOR_COMMANDS]
    : [];
  if (second === undefined || !actions.includes(second)) return null;
  await useCases.listContributions.checkContributor(contributor);
  const { json, verbose, view } = input;
  if (first === "template") {
    return json
      ? pretty({ templates: contributor.templates })
      : { text: templatesText(contributor.templates, verbose, view) };
  }
  if (first === "phase") {
    const phases = describePhases(contributor.phases);
    return json
      ? pretty({ phases })
      : {
          text: namedText(
            phases.map((p) => ({
              name: p.id,
              description: `${p.label}${p.defaultEnabled ? "" : " (off unless turned on)"}`,
            })),
            "Phases",
            view,
          ),
        };
  }
  return runRecordCommand(input, second);
}

/** What an operation did, as text if it says how that looks. */
export function operationOutput(
  operation: Operation,
  result: OperationResult,
  { json, view }: { readonly json: boolean; readonly view: ListView },
): CommandOutput {
  const ok = result.conflicts.length === 0;
  const asJson = { ...short({ ok, ...result }), failed: !ok };
  if (json || !operation.text) return asJson;
  if (!ok) {
    return {
      text: `${operationText(result)}\nRead what this is about again, correct the input, and run the operation again.`,
      failed: true,
      error: true,
    };
  }
  try {
    return { text: limitedText(operation.text(result), view) };
  } catch (err) {
    // It has run already, so what it did must not get lost.
    return {
      ...asJson,
      text: `The operation ran, but its text could not be written: ${err instanceof Error ? err.message : String(err)}\n${asJson.text}`,
    };
  }
}

async function runRecordCommand(
  input: ContributorCommandInput,
  action: string,
): Promise<CommandOutput> {
  const { useCases, contributor, verbose, ifRevision, json, view, match } =
    input;
  const [, , collection, given = input.id] = input.args;
  const usage = `Usage: atelier ${contributor.id} record ${
    action === "list"
      ? "list <collection> [--phase <phase>] [--match <text>]"
      : action === "upsert"
        ? "upsert <collection> [--id <id>] --json <path-or-json>"
        : `${action} <collection> <id>`
  }`;
  if (!collection) throw new Error(usage);
  const spec = collectionIn(contributor, collection);

  const drifted = async () =>
    driftedOf((await useCases.readSnapshot.getSnapshot()).drift);

  if (action === "list") {
    const all = await useCases.readContent.listRecords(collection, input.phase);
    const records = match
      ? all.filter((record) => recordContains(record, match))
      : all;
    if (json) {
      return pretty(
        verbose
          ? records
          : records.map(({ id, updatedAt, revision, data }) => ({
              id,
              collection,
              updatedAt,
              revision,
              data,
            })),
      );
    }
    const changed = await drifted();
    if (verbose) {
      return {
        text: cliList(view, {
          entries: records.map((r) => completeRecord(r, changed)),
          what: `Records in ${collection}`,
          empty: `There are no such records in ${collection}.`,
        }),
      };
    }
    const line = recordLines(contributor.collections);
    return {
      text: recordsText({
        collection,
        records: records.map((record) => ({
          id: `record:${collection}:${record.id}`,
          revision: computeRecordRevision(record),
          line: line(record),
        })),
        total: all.length,
        match,
        from: view.from,
        limit: view.limit,
        more: onCommandLine("For only some, add --match with a word."),
        drifted: changed,
      }),
    };
  }
  if (action === "upsert") {
    const data = await input.readJson();
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new Error(usage);
    }
    const saved = await useCases.saveRecord.upsertRecord(
      collection,
      data as Readonly<Record<string, unknown>>,
      given,
      ifRevision === undefined ? {} : { ifRevision },
    );
    const { id, updatedAt, revision } = saved;
    if (json) {
      return verbose
        ? pretty(saved)
        : short({ ok: true, collection, id, updatedAt, revision });
    }
    return {
      text: `Saved record:${collection}:${id}. revision: ${revision}${verbose ? `\n${completeRecord(saved, await drifted())}` : ""}`,
    };
  }

  // A collection with only one record has a fixed id.
  const id = given ?? (spec.cardinality === "singleton" ? "default" : null);
  if (!id) throw new Error(usage);
  if (action === "delete") {
    const result = await useCases.saveRecord.deleteRecord(collection, id);
    if (json) return short({ ok: true, collection, id, ...result });
    return {
      text: result.deleted
        ? `Deleted record:${collection}:${id}.`
        : `There was no record:${collection}:${id}. Nothing was deleted.`,
    };
  }
  const record = await useCases.readContent.getRecord(collection, id);
  if (!record) {
    throw new Error(
      `There is no record "${id}" in ${collection}. \`atelier ${contributor.id} record list ${collection}\` lists them.`,
    );
  }
  // As JSON also without the option, because it is changed and sent back.
  return pretty(record);
}

function contributorHelp(contributor: Contributor): string {
  const { id, kind, name, playbookId, collections } = contributor;
  const operations = allOperationsOf(contributor);
  const width = Math.max(0, ...operations.map((o) => o.name.length));
  const uses =
    kind === "playbook"
      ? "The Playbook"
      : playbookId
        ? `The extension of the Playbook "${playbookId}"`
        : "The extension";
  return [
    `${uses}: ${name}`,
    "",
    `Usage: atelier ${id} <command> [options]`,
    ...(collections.length > 0
      ? [
          "",
          "Records:",
          "  record list <collection> [--phase <phase>] [--match <text>] [--verbose]",
          "  record get <collection> <id>",
          "  record upsert <collection> [--id <id>] --json <path-or-json> [--if-revision <revision>] [--verbose]",
          "  record delete <collection> <id>",
          "  Collections:",
          ...collections.map((c) =>
            c.cardinality === "singleton"
              ? `    ${c.id}: one record, so you can leave out its id`
              : `    ${c.id}`,
          ),
        ]
      : []),
    ...(contributor.templates.length > 0
      ? ["", "Page templates:", "  template list"]
      : []),
    ...(contributor.phases.length > 0
      ? [
          "",
          "Phases:",
          "  phase list",
          `  They are ${describePhases(contributor.phases)
            .map((p) => p.id)
            .join(", ")}.`,
        ]
      : []),
    ...(operations.length > 0
      ? [
          "",
          "Operations, which do in one call what otherwise takes several:",
          ...operations.map(
            (o) => `  ${o.name.padEnd(width)}  ${o.description}`,
          ),
          `  Run one with \`atelier ${id} <operation> --json <path-or-json>\`. Add --help to see its input and its result.`,
        ]
      : []),
    "",
    "All commands take --workspace <dir> and --initiative <id>.",
    "They print short text, and all of it as JSON with --format json. A long list takes --from <n> and --no-limit.",
  ].join("\n");
}

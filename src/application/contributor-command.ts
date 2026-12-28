/**
 * The command of a Playbook or an extension, such as `atelier hyperagentic record list decisions`.
 * It reaches everything that the Playbook or the extension registered.
 */
import type { AtelierService } from "./atelier-service.ts";
import {
  allOperationsOf,
  type Contributor,
  collectionIn,
  describeOperation,
  describePhases,
} from "./contributors.ts";
import { CONTRIBUTOR_COMMANDS } from "./core-commands.ts";

export interface ContributorCommandInput {
  readonly service: AtelierService;
  readonly contributor: Contributor;
  /** Everything after the id of the Playbook or the extension. */
  readonly args: readonly string[];
  readonly help: boolean;
  readonly id: string | undefined;
  readonly phase: string | undefined;
  readonly ifRevision: string | undefined;
  readonly verbose: boolean;
  /** What `--json` has, or undefined without it. */
  readonly readJson: () => Promise<unknown>;
}

export interface CommandOutput {
  readonly text: string;
  readonly failed?: boolean;
}

const pretty = (value: unknown): CommandOutput => ({
  text: JSON.stringify(value, null, 2),
});
const short = (value: unknown): CommandOutput => ({
  text: JSON.stringify(value),
});

/** Null if there is no such command. */
export async function runContributorCommand(
  input: ContributorCommandInput,
): Promise<CommandOutput | null> {
  const { service, contributor, args } = input;
  const [first, second] = args;
  const operation = allOperationsOf(contributor).find((o) => o.name === first);
  if (operation && input.help) return pretty(describeOperation(operation));
  if (first === undefined || input.help) {
    return { text: contributorHelp(contributor) };
  }

  if (operation) {
    if (args.length > 1) return null;
    const takesInput = Object.keys(operation.input.properties ?? {}).length > 0;
    const data = (await input.readJson()) ?? (takesInput ? undefined : {});
    if (data === undefined) {
      throw new Error(
        `Usage: atelier ${contributor.id} ${first} --json <path-or-json>. Add --help to see its input.`,
      );
    }
    if (!contributor.operationsForAll.includes(operation)) {
      await service.checkContributor(contributor);
    }
    const result = await service.runOperation(first, data);
    const ok = result.conflicts.length === 0;
    return { ...short({ ok, ...result }), failed: !ok };
  }

  const actions: readonly string[] = Object.hasOwn(CONTRIBUTOR_COMMANDS, first)
    ? CONTRIBUTOR_COMMANDS[first as keyof typeof CONTRIBUTOR_COMMANDS]
    : [];
  if (second === undefined || !actions.includes(second)) return null;
  await service.checkContributor(contributor);
  if (first === "template") return pretty({ templates: contributor.templates });
  if (first === "phase") {
    return pretty({ phases: describePhases(contributor.phases) });
  }
  return runRecordCommand(input, second);
}

async function runRecordCommand(
  input: ContributorCommandInput,
  action: string,
): Promise<CommandOutput> {
  const { service, contributor, verbose, ifRevision } = input;
  const [, , collection, given = input.id] = input.args;
  const usage = `Usage: atelier ${contributor.id} record ${
    action === "list"
      ? "list <collection> [--phase <phase>]"
      : action === "upsert"
        ? "upsert <collection> [--id <id>] --json <path-or-json>"
        : `${action} <collection> <id>`
  }`;
  if (!collection) throw new Error(usage);
  const spec = collectionIn(contributor, collection);

  if (action === "list") {
    const records = await service.listRecords(collection, input.phase);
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
  if (action === "upsert") {
    const data = await input.readJson();
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new Error(usage);
    }
    const saved = await service.upsertRecord(
      collection,
      data as Readonly<Record<string, unknown>>,
      given,
      ifRevision === undefined ? {} : { ifRevision },
    );
    if (verbose) return pretty(saved);
    const { id, updatedAt, revision } = saved;
    return short({ ok: true, collection, id, updatedAt, revision });
  }

  // A collection with only one record has a fixed id.
  const id = given ?? (spec.cardinality === "singleton" ? "default" : null);
  if (!id) throw new Error(usage);
  if (action === "delete") {
    const result = await service.deleteRecord(collection, id);
    return short({ ok: true, collection, id, ...result });
  }
  const record = await service.getRecord(collection, id);
  if (!record) {
    throw new Error(`There is no record "${id}" in ${collection}.`);
  }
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
          "  record list <collection> [--phase <phase>] [--verbose]",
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
  ].join("\n");
}

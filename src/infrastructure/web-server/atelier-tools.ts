/**
 * The tools with which built-in agents read the workspace and take part in it. They run in the web
 * app, so an instance never opens the workspace itself. Operations are tools as well, and the only
 * ones that change pages and records.
 */

import { z } from "zod";
import { operationToolName } from "../../application/extending/index.ts";
import {
  findOrigin,
  overviewLine,
  relatedOrigins,
  resultText,
} from "../../application/signals/index.ts";
import {
  computePageRevision,
  computeRecordRevision,
  type JsonSchema,
  type Operation,
  type SearchScopeFilter,
} from "../../model/index.ts";
import { scanDocsExplorer } from "../adapters/docs/filesystem-docs-scanner.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import type { ToolInfo, ToolResult } from "../protocol/controller.ts";
import {
  artifactText,
  type Drifted,
  driftedOf,
  foundHit,
  listText,
  outlineText,
  type ReadArtifact,
  recordContains,
  recordLines,
  recordsText,
  searchedHits,
  searchText,
} from "../shared/agent-text.ts";
import type { UseCases } from "../shared/atelier.ts";

interface ToolContext {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
  readonly disk: Disk;
}

interface Tool extends ToolInfo {
  readonly run: (input: unknown, context: ToolContext) => Promise<ToolResult>;
}

const tool = <T>({
  schema,
  output,
  run,
  ...info
}: Omit<ToolInfo, "input" | "output"> & {
  readonly schema: z.ZodType<T>;
  readonly output?: z.ZodType;
  readonly run: (input: T, context: ToolContext) => Promise<ToolResult>;
}): Tool => ({
  ...info,
  input: z.toJSONSchema(schema, { io: "input" }) as JsonSchema,
  ...(output ? { output: z.toJSONSchema(output) as JsonSchema } : {}),
  run: async (input, context) => {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new Error(
        `The input is not valid.\n${z.prettifyError(parsed.error)}`,
      );
    }
    return run(parsed.data, context);
  },
});

const artifactId = z
  .string()
  .describe("`page:<slug>` or `record:<collection>:<id>`");

const from = z
  .number()
  .int()
  .min(1)
  .optional()
  .describe("The number of the first one to show");

const found = z.looseObject({
  id: z.string(),
  revision: z.string(),
});

const driftedArtifacts = async (useCases: UseCases): Promise<Drifted> =>
  driftedOf((await useCases.readSnapshot.getSnapshot()).drift);

const readOne = async (
  useCases: UseCases,
  id: string,
): Promise<ReadArtifact> => {
  const [kind = "", collection = "", ...rest] = id.split(":");
  if (kind === "page") {
    const page = await useCases.readContent.getPage(id.slice("page:".length));
    if (!page) throw new Error(`There is no page "${id}".`);
    return { id, revision: computePageRevision(page), ...page };
  }
  if (kind !== "record" || rest.length === 0) {
    throw new Error(
      `"${id}" is not an id. Use page:<slug> or record:<collection>:<id>.`,
    );
  }
  const record = await useCases.readContent.getRecord(
    collection,
    rest.join(":"),
  );
  if (!record) throw new Error(`There is no record "${id}".`);
  return { id, revision: computeRecordRevision(record), record };
};

const TOOLS: readonly Tool[] = [
  tool({
    name: "atelier_outline",
    label: "Outline",
    description:
      "Lists the pages of the initiative with one line each, and how many records each collection has. Start here.",
    schema: z.object({
      phase: z.string().optional().describe("Only the pages of this phase"),
      from,
    }),
    output: z.looseObject({
      initiative: z.looseObject({ id: z.string(), title: z.string() }),
      pages: z.array(z.looseObject({ slug: z.string(), title: z.string() })),
      collections: z.record(z.string(), z.number()),
    }),
    run: async ({ phase, from }, { useCases }) => {
      const outline = await useCases.readContent.getOutline();
      const drifted = await driftedArtifacts(useCases);
      return {
        text: outlineText(outline, drifted, {
          phase,
          ...(from ? { from } : {}),
        }),
        data: outline,
      };
    },
  }),
  tool({
    name: "atelier_read",
    label: "Read",
    description:
      "Reads pages and records completely. Each one comes with its revision, which you need to change it.",
    complete: true,
    schema: z.object({ ids: z.array(artifactId).min(1).max(20) }),
    output: z.array(found),
    run: async ({ ids }, { useCases }) => {
      const data = await Promise.all(ids.map((id) => readOne(useCases, id)));
      const drifted = await driftedArtifacts(useCases);
      return {
        text: data.map((one) => artifactText(one, drifted)).join("\n\n"),
        data,
      };
    },
  }),
  tool({
    name: "atelier_records",
    label: "Records",
    description:
      "Lists the records of a collection with one line each. Read one to get all of it.",
    schema: z.object({
      collection: z.string(),
      match: z
        .string()
        .optional()
        .describe(
          "Only those with this text in their id or data, such as a word of the title",
        ),
      from,
    }),
    output: z.array(found),
    run: async ({ collection, match, from }, { useCases }) => {
      const all = await useCases.readContent.listRecords(collection);
      const line = recordLines(await useCases.readContent.listCollections());
      const data = all
        .filter((record) => !match || recordContains(record, match))
        .map((record) => ({
          id: `record:${collection}:${record.id}`,
          revision: computeRecordRevision(record),
          record,
        }));
      return {
        text: recordsText({
          collection,
          records: data.map((r) => ({ ...r, line: line(r.record) })),
          total: all.length,
          match,
          from,
          drifted: await driftedArtifacts(useCases),
        }),
        // Everything, also what the text has no room for.
        data: data.slice((from ?? 1) - 1),
      };
    },
  }),
  tool({
    name: "atelier_search",
    label: "Search",
    description:
      "Searches the pages, records, and comments of the workspace, and the documentation of the project. Each place that it finds is one line.",
    schema: z.object({
      query: z.string().min(1),
      collection: z.string().optional(),
      page: z.string().optional().describe("Only in this page"),
      limit: z.number().int().min(1).max(50).default(10),
      from,
    }),
    output: z.array(
      z.looseObject({
        id: z.string().optional(),
        kind: z.string(),
        title: z.string(),
        path: z.string(),
        snippet: z.string(),
      }),
    ),
    run: async (
      { query, collection, page, limit, from },
      { useCases, workspaceDir, disk },
    ) => {
      const filter: SearchScopeFilter = {
        scope: "all",
        // All of them, to say how many there are.
        limit: Number.POSITIVE_INFINITY,
        ...(collection ? { collection } : {}),
        ...(page ? { pageSlug: page } : {}),
      };
      const { hits } = await useCases.search.search(
        query,
        filter,
        scanDocsExplorer(workspaceDir, { disk }),
      );
      const searched = searchedHits(
        hits,
        (await useCases.readSnapshot.getSnapshot()).records,
        await useCases.readContent.listCollections(),
      );
      const start = (from ?? 1) - 1;
      return {
        text: searchText(query, searched, {
          ...(from ? { from } : {}),
          count: limit,
        }),
        data: hits.slice(start, start + limit).map(foundHit),
      };
    },
  }),
  tool({
    name: "atelier_overview",
    label: "Overview",
    description:
      "Shows what other agents did and do, with one line for each task origin.",
    schema: z.object({
      id: z.string().optional().describe("Only what is related to this origin"),
      from,
    }),
    run: async ({ id, from }, { useCases }) => {
      const origins = await useCases.readSignals.listOriginOverview();
      const shown = id
        ? relatedOrigins(findOrigin(origins, id), origins)
        : origins;
      return {
        text: listText({
          entries: shown.map(overviewLine),
          what: "Work of agents",
          empty: "There is nothing yet.",
          from,
          more: (next) =>
            `For the next ones, pass from: ${next}. For only what is related to one origin, pass id.`,
        }),
      };
    },
  }),
  tool({
    name: "atelier_result",
    label: "Result",
    description: "Shows the result of a task origin or what it changed.",
    schema: z.object({
      id: z.string(),
      changes: z.boolean().default(false),
      file: z
        .string()
        .optional()
        .describe("Only the changes of this path, page, or record"),
    }),
    run: async ({ id, changes, file }, { useCases }) => {
      const origin = findOrigin(
        await useCases.readSignals.listOriginOverview(),
        id,
      );
      return {
        text:
          changes || file
            ? ((await useCases.readSignals.readOriginChanges(origin, file)) ??
              "The changes are not on this computer.")
            : resultText(origin),
      };
    },
  }),
];

/** The tool of an operation. A script gets its whole result. */
export const operationTool = (operation: Operation): ToolInfo => ({
  name: operationToolName(operation),
  label: operation.name,
  description: `The operation \`${operation.name}\`. ${operation.description}`,
  input: operation.input,
  output: {
    type: "object",
    properties: {
      checked: { type: "array", items: { type: "string" } },
      conflicts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            on: { type: "string" },
            reason: { type: "string" },
            currentRevision: { type: "string" },
          },
          required: ["on", "reason"],
        },
      },
      data: operation.output,
    },
    required: ["checked", "conflicts"],
  },
});

/** These only read, and what they say has to fit together. */
const READING_TOOLS: ReadonlySet<string> = new Set([
  "atelier_outline",
  "atelier_read",
  "atelier_records",
  "atelier_search",
  "atelier_overview",
  "atelier_result",
]);

export const ATELIER_TOOLS: readonly ToolInfo[] = TOOLS.map(
  ({ run: _run, ...info }) => info,
);

export async function runAtelierTool(
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`There is no tool "${name}".`);
  return READING_TOOLS.has(name)
    ? context.useCases.store.readTogether(() => found.run(input, context))
    : found.run(input, context);
}

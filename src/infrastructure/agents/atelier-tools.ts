/**
 * The tools with which built-in agents read the workspace and take part in it. They run in the web
 * app, so an instance never opens the workspace itself. Operations are tools as well, and the only
 * ones that change pages and records.
 */
import { z } from "zod";
import {
  artifactText,
  type Drifted,
  type FoundHit,
  listText,
  outlineText,
  type ReadArtifact,
  recordContains,
  recordLine,
  recordsText,
  type SearchedHit,
  searchText,
} from "../../application/agent-text.ts";
import type { AtelierService } from "../../application/atelier-service.ts";
import { operationToolName } from "../../application/core-commands.ts";
import {
  findSource,
  overviewLine,
  relatedSources,
  resultText,
} from "../../application/source-overview.ts";
import {
  computePageRevision,
  computeRecordRevision,
  type JsonSchema,
  type Operation,
  type SearchHit,
  type SearchScopeFilter,
} from "../../model/index.ts";
import { scanDocsExplorer } from "../docs/filesystem-docs-scanner.ts";

export interface ToolInfo {
  readonly name: string;
  /** What a person sees in the console. */
  readonly label: string;
  readonly description: string;
  readonly input: JsonSchema;
  /** Of what a script gets. Without it, a script gets the text. */
  readonly output?: JsonSchema;
  /** Its text is never cut, because the agent asked for all of it. */
  readonly complete?: boolean;
}

export interface ToolResult {
  /** What the model reads. */
  readonly text: string;
  /** Everything, for a script. */
  readonly data?: unknown;
}

interface ToolContext {
  readonly service: AtelierService;
  readonly workspaceDir: string;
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

const driftedArtifacts = async (service: AtelierService): Promise<Drifted> =>
  new Map(
    (await service.getSnapshot()).drift.nodes
      .filter((node) => node.drifted)
      .map((node) => [node.id, node.driftReasons.map((r) => r.upstreamId)]),
  );

const lineOf = async (service: AtelierService) => {
  const specs = new Map(
    (await service.listCollections()).map((spec) => [spec.id, spec]),
  );
  return (record: Parameters<typeof recordLine>[0]) =>
    recordLine(record, specs.get(record.collection));
};

const readOne = async (
  service: AtelierService,
  id: string,
): Promise<ReadArtifact> => {
  const [kind = "", collection = "", ...rest] = id.split(":");
  if (kind === "page") {
    const page = await service.getPage(id.slice("page:".length));
    if (!page) throw new Error(`There is no page "${id}".`);
    return { id, revision: computePageRevision(page), ...page };
  }
  if (kind !== "record" || rest.length === 0) {
    throw new Error(
      `"${id}" is not an id. Use page:<slug> or record:<collection>:<id>.`,
    );
  }
  const record = await service.getRecord(collection, rest.join(":"));
  if (!record) throw new Error(`There is no record "${id}".`);
  return { id, revision: computeRecordRevision(record), record };
};

/** A hit with the id that `atelier_read` takes, if it is a page or a record. */
const foundItem = ({
  id,
  groupKey: _,
  initiativeId,
  score: __,
  ...hit
}: SearchHit): FoundHit => ({
  ...(hit.kind === "page" && hit.pageSlug
    ? { id: `page:${hit.pageSlug}` }
    : {}),
  ...(hit.kind === "record"
    ? { id: id.replace(`record:${initiativeId}:`, "record:") }
    : {}),
  ...hit,
});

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
    run: async ({ phase, from }, { service }) => {
      const outline = await service.getOutline();
      const drifted = await driftedArtifacts(service);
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
    run: async ({ ids }, { service }) => {
      const data = await Promise.all(ids.map((id) => readOne(service, id)));
      const drifted = await driftedArtifacts(service);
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
      "Lists the records of a collection, such as decisions or questions, with one line each. Read one to get all of it.",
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
    run: async ({ collection, match, from }, { service }) => {
      const all = await service.listRecords(collection);
      const line = await lineOf(service);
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
          drifted: await driftedArtifacts(service),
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
      { service, workspaceDir },
    ) => {
      const filter: SearchScopeFilter = {
        scope: "all",
        // All of them, to say how many there are.
        limit: Number.POSITIVE_INFINITY,
        ...(collection ? { collection } : {}),
        ...(page ? { pageSlug: page } : {}),
      };
      const { hits } = await service.search(
        query,
        filter,
        scanDocsExplorer(workspaceDir),
      );
      const line = await lineOf(service);
      const { records } = await service.getSnapshot();
      const lines = new Map<string, string>(
        Object.entries(records).flatMap(([name, list]) =>
          list.map((r) => [`record:${name}:${r.id}`, line(r)] as const),
        ),
      );
      const searched = hits.map((hit): SearchedHit => {
        const item = foundItem(hit);
        const own = item.id ? lines.get(item.id) : undefined;
        return {
          ...item,
          ...(own ? { line: own } : {}),
          ...(hit.kind === "comment"
            ? { commentId: hit.id.slice(hit.id.lastIndexOf(":") + 1) }
            : {}),
        };
      });
      const start = (from ?? 1) - 1;
      return {
        text: searchText(query, searched, {
          ...(from ? { from } : {}),
          count: limit,
        }),
        data: hits.slice(start, start + limit).map(foundItem),
      };
    },
  }),
  tool({
    name: "atelier_overview",
    label: "Overview",
    description:
      "Shows what other agents did and do, such as the steps of a plan, with one line each.",
    schema: z.object({
      id: z.string().optional().describe("Only what is related to this step"),
      from,
    }),
    run: async ({ id, from }, { service }) => {
      const sources = await service.listSourceOverview();
      const shown = id
        ? relatedSources(findSource(sources, id), sources)
        : sources;
      return {
        text: listText({
          entries: shown.map(overviewLine),
          what: "Work of agents",
          empty: "There is nothing yet.",
          from,
          more: (next) =>
            `For the next ones, pass from: ${next}. For only what is related to a step, pass id.`,
        }),
      };
    },
  }),
  tool({
    name: "atelier_result",
    label: "Result",
    description: "Shows the result of a step, or what it changed.",
    schema: z.object({
      id: z.string(),
      changes: z.boolean().default(false),
      file: z
        .string()
        .optional()
        .describe("Only the changes of this path, page, or record"),
    }),
    run: async ({ id, changes, file }, { service }) => {
      const source = findSource(await service.listSourceOverview(), id);
      return {
        text:
          changes || file
            ? ((await service.readSourceChanges(source, file)) ??
              "The changes are not on this computer.")
            : resultText(source),
      };
    },
  }),
  tool({
    name: "atelier_comment",
    label: "Comment",
    description:
      "Leaves a comment on a page or record. Use it for something the user should see there, and not for the result of a task.",
    schema: z.object({
      on: artifactId,
      text: z.string().min(1),
    }),
    run: async ({ on, text }, { service }) => {
      const found = await readOne(service, on);
      const isPage = "slug" in found;
      const { phase } = isPage
        ? found
        : (found.record as { readonly phase?: unknown });
      const { id } = await service.addComment({
        phase: typeof phase === "string" ? phase : "default",
        target: isPage
          ? { kind: "page", id: found.slug, label: found.title }
          : { kind: "record", id: found.record.id },
        body: text,
        author: "agent",
        // It is for the user, so it must not wait for an agent.
        status: "sent",
      });
      return { text: `Saved comment ${id}.` };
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
  return found.run(input, context);
}

/**
 * The tools with which built-in agents read the workspace and take part in it. They run in the web
 * app, so an instance never opens the workspace itself. Operations are tools as well, and the only
 * ones that change pages and records.
 */
import { z } from "zod";
import type { AtelierService } from "../../application/atelier-service.ts";
import {
  findSource,
  overviewText,
  relatedSources,
  resultText,
} from "../../application/source-overview.ts";
import {
  computePageRevision,
  computeRecordRevision,
  type JsonSchema,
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
}

interface ToolContext {
  readonly service: AtelierService;
  readonly workspaceDir: string;
}

interface Tool extends ToolInfo {
  readonly run: (input: unknown, context: ToolContext) => Promise<unknown>;
}

const tool = <T>(
  name: string,
  label: string,
  description: string,
  schema: z.ZodType<T>,
  run: (input: T, context: ToolContext) => Promise<unknown>,
): Tool => ({
  name,
  label,
  description,
  input: z.toJSONSchema(schema, { io: "input" }) as JsonSchema,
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

const readOne = async (service: AtelierService, id: string) => {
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
}: SearchHit) => ({
  ...(hit.kind === "page" && hit.pageSlug
    ? { id: `page:${hit.pageSlug}` }
    : {}),
  ...(hit.kind === "record"
    ? { id: id.replace(`record:${initiativeId}:`, "record:") }
    : {}),
  ...hit,
});

const TOOLS: readonly Tool[] = [
  tool(
    "atelier_outline",
    "Outline",
    "Lists the pages of the initiative with one line each, and how many records each collection has. Start here.",
    z.object({}),
    (_, { service }) => service.getOutline(),
  ),
  tool(
    "atelier_read",
    "Read",
    "Reads pages and records. Each one comes with its revision, which you need to change it.",
    z.object({ ids: z.array(artifactId).min(1).max(20) }),
    async ({ ids }, { service }) =>
      Promise.all(ids.map((id) => readOne(service, id))),
  ),
  tool(
    "atelier_records",
    "Records",
    "Lists the records of a collection, such as decisions or questions.",
    z.object({ collection: z.string() }),
    async ({ collection }, { service }) =>
      (await service.listRecords(collection)).map((record) => ({
        id: `record:${collection}:${record.id}`,
        revision: computeRecordRevision(record),
        record,
      })),
  ),
  tool(
    "atelier_search",
    "Search",
    "Searches the pages, records, and comments of the workspace, and the documentation of the project.",
    z.object({
      query: z.string().min(1),
      collection: z.string().optional(),
      page: z.string().optional().describe("Only in this page"),
      limit: z.number().int().min(1).max(50).default(10),
    }),
    async ({ query, collection, page, limit }, { service, workspaceDir }) => {
      const filter: SearchScopeFilter = {
        scope: "all",
        limit,
        ...(collection ? { collection } : {}),
        ...(page ? { pageSlug: page } : {}),
      };
      const { hits } = await service.search(
        query,
        filter,
        scanDocsExplorer(workspaceDir),
      );
      return hits.map(foundItem);
    },
  ),
  tool(
    "atelier_overview",
    "Overview",
    "Shows what other agents did and do, such as the steps of a plan, with one line each.",
    z.object({
      id: z.string().optional().describe("Only what is related to this step"),
    }),
    async ({ id }, { service }) => {
      const sources = await service.listSourceOverview();
      return (
        overviewText(
          id ? relatedSources(findSource(sources, id), sources) : sources,
        ) || "There is nothing yet."
      );
    },
  ),
  tool(
    "atelier_result",
    "Result",
    "Shows the result of a step, or what it changed.",
    z.object({
      id: z.string(),
      changes: z.boolean().default(false),
      file: z
        .string()
        .optional()
        .describe("Only the changes of this path, page, or record"),
    }),
    async ({ id, changes, file }, { service }) => {
      const source = findSource(await service.listSourceOverview(), id);
      return changes || file
        ? ((await service.readSourceChanges(source, file)) ??
            "The changes are not on this computer.")
        : resultText(source);
    },
  ),
  tool(
    "atelier_comment",
    "Comment",
    "Leaves a comment on a page or record. Use it for something the user should see there, and not for the result of a task.",
    z.object({
      on: artifactId,
      text: z.string().min(1),
    }),
    async ({ on, text }, { service }) => {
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
      return { saved: `comment ${id}` };
    },
  ),
];

export const ATELIER_TOOLS: readonly ToolInfo[] = TOOLS.map(
  ({ run: _run, ...info }) => info,
);

export async function runAtelierTool(
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<unknown> {
  const found = TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`There is no tool "${name}".`);
  return found.run(input, context);
}

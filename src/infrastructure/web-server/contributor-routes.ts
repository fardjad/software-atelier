/**
 * The routes that Core creates for each Playbook and extension, next to those that it brings
 * itself: its records, operations, page templates, and phases.
 */
import { type Context, Hono } from "hono";
import type { AtelierService } from "../../application/atelier-service.ts";
import {
  allOperationsOf,
  type Contributor,
  collectionIn,
  describeOperation,
  describePhases,
} from "../../application/contributors.ts";
import { CONTRIBUTOR_ROUTES } from "../../application/core-commands.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";
import {
  type LoadedWorkspaceExtension,
  reportExtensionFailure,
} from "../adapters/extensions/workspace-extensions.ts";

/** The revision that a page or record must still have. */
export function ifMatch(c: Context): { readonly ifRevision?: string } {
  const revision = c.req.header("If-Match");
  return revision ? { ifRevision: revision } : {};
}

type Body = Record<string, unknown>;

/** The data of a record can be in `data`, or be the whole body. */
const dataOf = (body: Body): Body =>
  body.data && typeof body.data === "object" ? (body.data as Body) : body;

export function addContributorRoutes(
  router: Hono,
  service: AtelierService,
  contributor: Contributor,
): void {
  const operations = allOperationsOf(contributor);

  router.get("/records/:collection", async (c) => {
    const { id: collection } = collectionIn(
      contributor,
      c.req.param("collection"),
    );
    const records = await service.listRecords(collection, c.req.query("phase"));
    return c.json({ collection, records });
  });

  router.get("/records/:collection/:id", async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    const record = await service.getRecord(spec.id, c.req.param("id"));
    return record
      ? c.json(record)
      : c.json({ error: "There is no such record." }, 404);
  });

  router.post("/records/:collection", async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    const body = (await c.req.json()) as Body;
    return c.json(
      await service.upsertRecord(
        spec.id,
        dataOf(body),
        typeof body.id === "string" ? body.id : undefined,
        ifMatch(c),
      ),
    );
  });

  router.put("/records/:collection/:id", async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    return c.json(
      await service.upsertRecord(
        spec.id,
        dataOf((await c.req.json()) as Body),
        c.req.param("id"),
        ifMatch(c),
      ),
    );
  });

  router.delete("/records/:collection/:id", async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    const result = await service.deleteRecord(spec.id, c.req.param("id"));
    return c.json({ ok: true, ...result });
  });

  router.get("/operations", (c) =>
    c.json({ operations: operations.map(describeOperation) }),
  );

  router.post("/operations/:name", async (c) => {
    const name = c.req.param("name");
    if (!operations.some((o) => o.name === name)) {
      return c.json({ error: `There is no operation "${name}" here.` }, 404);
    }
    const result = await service.runOperation(name, await c.req.json());
    const ok = result.conflicts.length === 0;
    return c.json({ ok, ...result }, ok ? 200 : 409);
  });

  router.get("/templates", (c) => c.json({ templates: contributor.templates }));

  router.get("/phases", (c) =>
    c.json({ phases: describePhases(contributor.phases) }),
  );
}

/** The routes of an initiative. The parameter is not `:id`, so that other routes can use that. */
export const INITIATIVE_ROUTE = "/api/initiatives/:initiative";

/** Where the routes of a Playbook or an extension are, below the one of the initiative. */
export const contributorPath = ({
  kind,
  id,
}: Pick<Contributor, "kind" | "id">): string =>
  `${kind === "playbook" ? "playbooks" : "extensions"}/${id}`;

/**
 * Gives each Playbook and extension a router of its own, and nothing else of the app. The routes
 * for its records, operations, page templates, and phases are from Core.
 */
export async function mountContributorRoutes(input: {
  readonly app: Hono;
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly extensions: readonly LoadedWorkspaceExtension[];
}): Promise<readonly string[]> {
  const { app, service, events } = input;
  const mounted: string[] = [];
  for (const contributor of await service.listContributors()) {
    const { id } = contributor;
    const bundle = service.playbookRegistry.get(id);
    const module = input.extensions.find(
      // One whose Playbook was refused has no routes either.
      (e) => e.id === id && e.module.playbookBundle === bundle,
    )?.module;
    const basePath = `${INITIATIVE_ROUTE}/${contributorPath(contributor)}`;

    const router = new Hono();
    router.use("*", async (_c, next) => {
      await service.checkContributor(contributor);
      await next();
    });
    addContributorRoutes(router, service, contributor);
    try {
      const own = new Hono();
      const context = { router: own, id, basePath, service, events };
      if (module?.registerRoutes) await module.registerRoutes(context);
      else await bundle?.registerServerRoutes?.(context);
      checkOwnRoutes(id, own);
      router.route("/", own);
    } catch (err) {
      if (!module) throw err;
      reportExtensionFailure(id, err);
    }
    app.route(basePath, router);
    mounted.push(basePath);
  }
  return mounted;
}

/** Core has these, so a route of a Playbook there would never be reached. */
function checkOwnRoutes(id: string, router: Hono): void {
  const taken: readonly string[] = CONTRIBUTOR_ROUTES;
  for (const { path } of router.routes) {
    const [first = ""] = path.replace(/^\/+/, "").split("/");
    if (!taken.includes(first)) continue;
    throw new Error(
      `The routes of "${id}" cannot start with "/${first}", because Atelier uses that for what "${id}" registers. Choose another name for "${path}".`,
    );
  }
}

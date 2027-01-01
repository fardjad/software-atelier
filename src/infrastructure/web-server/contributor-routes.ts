/**
 * The routes that Core creates for each Playbook and extension, next to those that it brings
 * itself: its records, operations, page templates, and phases.
 */
import { type Context, Hono } from "hono";
import {
  allOperationsOf,
  CONTRIBUTOR_ROUTES,
  type Contributor,
  collectionIn,
  describeOperation,
  describePhases,
} from "../../application/extending/index.ts";
import type { Need } from "../../model/index.ts";
import type { EventBus } from "../adapters/events/event-bus.ts";
import type {
  LoadedWorkspaceExtension,
  PlaybookServerContext,
  reportExtensionFailure,
} from "../adapters/extensions/workspace-extensions.ts";
import { atelierFor, type UseCases } from "../shared/atelier.ts";
import { addDefaultNeeds, needs } from "./needs.ts";

/** The revision that a page or record must still have. */
export function ifMatch(c: Context): { readonly ifRevision?: string } {
  const revision = c.req.header("If-Match");
  return revision ? { ifRevision: revision } : {};
}

type Body = Record<string, unknown>;

/** The data of a record can be in `data`, or be the whole body. */
const dataOf = (body: Body): Body =>
  body.data && typeof body.data === "object" ? (body.data as Body) : body;

function addContributorRoutes(
  router: Hono,
  useCases: UseCases,
  contributor: Contributor,
): void {
  const operations = allOperationsOf(contributor);

  router.get("/records/:collection", needs("read"), async (c) => {
    const { id: collection } = collectionIn(
      contributor,
      c.req.param("collection"),
    );
    const records = await useCases.readContent.listRecords(
      collection,
      c.req.query("phase"),
    );
    return c.json({ collection, records });
  });

  router.get("/records/:collection/:id", needs("read"), async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    const record = await useCases.readContent.getRecord(
      spec.id,
      c.req.param("id"),
    );
    return record
      ? c.json(record)
      : c.json({ error: "There is no such record." }, 404);
  });

  router.post("/records/:collection", needs("write"), async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    const body = (await c.req.json()) as Body;
    return c.json(
      await useCases.saveRecord.upsertRecord(
        spec.id,
        dataOf(body),
        typeof body.id === "string" ? body.id : undefined,
        ifMatch(c),
      ),
    );
  });

  router.put("/records/:collection/:id", needs("write"), async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    return c.json(
      await useCases.saveRecord.upsertRecord(
        spec.id,
        dataOf((await c.req.json()) as Body),
        c.req.param("id"),
        ifMatch(c),
      ),
    );
  });

  router.delete("/records/:collection/:id", needs("write"), async (c) => {
    const spec = collectionIn(contributor, c.req.param("collection"));
    const result = await useCases.saveRecord.deleteRecord(
      spec.id,
      c.req.param("id"),
    );
    return c.json({ ok: true, ...result });
  });

  router.get("/operations", needs("read"), (c) =>
    c.json({ operations: operations.map(describeOperation) }),
  );

  // Each one has a route of its own, because each one needs something else.
  for (const operation of operations) {
    const need = useCases.loadPlaybooks.registry.needOf({
      ...operation,
      playbook: contributor.id,
    });
    router.post(`/operations/${operation.name}`, needs(need), async (c) => {
      const result = await useCases.runOperation.runOperation(
        operation.name,
        await c.req.json(),
      );
      const ok = result.conflicts.length === 0;
      return c.json({ ok, ...result }, ok ? 200 : 409);
    });
  }
  router.post("/operations/:name", needs("read"), (c) => {
    const name = c.req.param("name");
    return c.json({ error: `There is no operation "${name}" here.` }, 404);
  });
}

function addMetadataRoutes(
  router: Hono,
  useCases: UseCases,
  contributor: Contributor,
): void {
  const current = async () => {
    const next = (await useCases.listContributions.listContributors()).find(
      ({ id, kind }) => id === contributor.id && kind === contributor.kind,
    );
    if (next) await useCases.listContributions.checkContributor(next);
    return next;
  };

  router.get("/templates", needs("read"), async (c) => {
    const next = await current();
    return next
      ? c.json({ templates: next.templates })
      : c.json({ error: "There is no such Playbook or extension." }, 404);
  });

  router.get("/phases", needs("read"), async (c) => {
    const next = await current();
    return next
      ? c.json({ phases: describePhases(next.phases) })
      : c.json({ error: "There is no such Playbook or extension." }, 404);
  });
}

/** The routes of an initiative. The parameter is not `:id`, so that other routes can use that. */
export const INITIATIVE_ROUTE = "/api/initiatives/:initiative";

/** Where the routes of a Playbook or an extension are, below the one of the initiative. */
export const contributorPath = ({
  kind,
  id,
}: Pick<Contributor, "kind" | "id">): string =>
  `${kind === "playbook" ? "playbooks" : "extensions"}/${id}`;

/** The own routes of each Playbook and extension, by path. Its code declares them only once. */
export type OwnRouters = Map<string, Hono>;

/**
 * Gives each Playbook and extension a router of its own, and nothing else of the app. The routes
 * for its records, operations, page templates, and phases are from Core.
 */
export async function mountContributorRoutes(input: {
  readonly app: Hono;
  readonly useCases: UseCases;
  readonly events: EventBus;
  readonly readProjectFile: PlaybookServerContext["readProjectFile"];
  readonly extensions: readonly LoadedWorkspaceExtension[];
  readonly reportFailure: typeof reportExtensionFailure;
  /** Keeps them for the next app. */
  readonly ownRouters: OwnRouters;
}): Promise<readonly string[]> {
  const { app, events, useCases, ownRouters } = input;
  const atelier = atelierFor(useCases);
  const mounted: string[] = [];
  for (const contributor of await useCases.listContributions.listContributors()) {
    const { id } = contributor;
    const bundle = useCases.loadPlaybooks.registry.get(id);
    const module = input.extensions.find(
      // One whose Playbook was refused has no routes either.
      (e) => e.id === id && e.module.playbookBundle === bundle,
    )?.module;
    const basePath = `${INITIATIVE_ROUTE}/${contributorPath(contributor)}`;

    const router = new Hono();
    // The metadata routes check the current declaration, not the startup copy below.
    addMetadataRoutes(router, useCases, contributor);
    router.use("*", async (_c, next) => {
      await useCases.listContributions.checkContributor(contributor);
      await next();
    });
    addContributorRoutes(router, useCases, contributor);
    let own = ownRouters.get(basePath);
    if (!own) {
      own = new Hono();
      ownRouters.set(basePath, own);
      try {
        const context: PlaybookServerContext = {
          router: own,
          id,
          basePath,
          atelier,
          events,
          readProjectFile: input.readProjectFile,
          needs: (need, options) => needs(ownNeed(useCases, id, need), options),
        };
        if (module?.registerRoutes) await module.registerRoutes(context);
        else await bundle?.registerServerRoutes?.(context);
        checkOwnRoutes(id, own);
        addDefaultNeeds(own);
      } catch (err) {
        if (!module) throw err;
        own = new Hono();
        ownRouters.set(basePath, own);
        input.reportFailure(id, err);
      }
    }
    router.route("/", own);
    app.route(basePath, router);
    mounted.push(basePath);
  }
  return mounted;
}

/** What a route of a Playbook or an extension means with a need, with the whole name. */
function ownNeed(useCases: UseCases, id: string, need: Need): Need {
  if (need === "public") {
    throw new Error(
      `A route of "${id}" cannot be public. Only routes of Atelier work without a key.`,
    );
  }
  return KINDS_OF_KEYS.includes(need)
    ? need
    : useCases.loadPlaybooks.registry.permissionOf(id, need);
}

const KINDS_OF_KEYS: readonly Need[] = ["admin", "person", "controller"];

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

import { randomBytes } from "node:crypto";
import { watch } from "node:fs";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ServerWebSocket } from "bun";
import { type Context, Hono } from "hono";
import { compress } from "hono/compress";
import { z } from "zod";
import { saveRoleSettingsSchema } from "../../application/agents/index.ts";
import {
  InitiativeIdError,
  InitiativeNotFoundError,
  NoInitiativeError,
  RecordIdError,
  WorkspaceVersionError,
} from "../../application/workspace/index.ts";
import {
  type CommentTarget,
  type NewTask,
  type PageType,
  type PhaseId,
  RevisionConflictError,
  type SearchRecordKind,
  type SearchScopeFilter,
  type SignalTarget,
} from "../../model/index.ts";
import { scanDocsExplorer } from "../adapters/docs/filesystem-docs-scanner.ts";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import type { EventBus } from "../adapters/events/event-bus.ts";
import {
  buildStandaloneExtensions,
  type StandaloneExtensionBundle,
} from "../adapters/extensions/standalone-extension-builder.ts";
import {
  extensionFailureText,
  type LoadedWorkspaceExtension,
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "../adapters/extensions/workspace-extensions.ts";
import { COMMAND_PATH } from "../protocol/commands.ts";
import { EXPORT_PATH } from "../protocol/export.ts";
import { LISTEN_PATH } from "../protocol/listener.ts";
import type { SavedKeys } from "../protocol/saved-keys.ts";
import { WEB_APP_PATH } from "../protocol/web-app.ts";
import {
  type AtelierInputs,
  resolveUseCases,
  type UseCases,
} from "../shared/atelier.ts";
import { captureAtelierCode } from "../shared/code-version.ts";
import { parseAddress } from "../shared/navigation.ts";
import {
  type ClientAssets,
  createLiveClientAssets,
  defaultClientAssetsDir,
} from "./client-assets.ts";
import { commandRoute } from "./command-route.ts";
import {
  INITIATIVE_ROUTE,
  ifMatch,
  mountContributorRoutes,
} from "./contributor-routes.ts";
import { exportRoute } from "./export-route.ts";
import { type AgentsSocketData, createAgentHub } from "./hub.ts";
import { listenRoute } from "./listen-route.ts";
import {
  EVENTS_PATH,
  type EventsSocketData,
  openEvents,
} from "./live-events.ts";
import { LOCAL_ADDRESS, rejectNonLocalRequest } from "./local-only.ts";
import { trackWebAppCode } from "./web-app-code.ts";
import { bindWebApp, registerWebApp } from "./web-app-registration.ts";

const phaseSchema = z.string().min(1);

const savedKeysSchema = z.object({
  add: z.array(z.string()).exactOptional(),
  remove: z.array(z.string()).exactOptional(),
});
const deletedKeysSchema = z.object({
  initiative: z.string(),
  remove: z.array(z.string()),
});

const initiativePatchSchema = z.object({
  title: z.string().min(1).optional(),
  goal: z.string().optional(),
  enabledPhases: z.array(phaseSchema).optional(),
  agentLimitPerDay: z.number().positive().nullable().optional(),
});

const pageUpsertSchema = z.object({
  slug: z.string().min(1),
  phase: phaseSchema,
  pageType: z.string().min(1).optional(),
  order: z.number().optional(),
  parentSlug: z.string().nullable().optional(),
  dependsOn: z.array(z.string()).optional(),
  title: z.string().min(1),
  summary: z.string().default(""),
  guidance: z.string().optional(),
  body: z.string().default(""),
});

const pageMoveSchema = z.object({
  phase: phaseSchema,
  parentSlug: z.string().nullable().optional(),
  order: z.number().optional(),
});

const commentTargetSchema = z.object({
  kind: z.string().min(1),
  id: z.string().min(1),
  label: z.string().optional(),
  artifactId: z.string().min(1).optional(),
  selector: z.string().optional(),
  region: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
      matchedComponents: z.array(z.string()),
      textExcerpt: z.string().optional(),
    })
    .optional(),
  textSelection: z
    .object({
      quote: z.string(),
      prefix: z.string().optional(),
      suffix: z.string().optional(),
      containerComponent: z.string().optional(),
      heading: z.string().optional(),
      pageSlug: z.string().optional(),
      inSavedContent: z.boolean().optional(),
      savedAnchor: z.boolean().optional(),
    })
    .optional(),
});

const commentCreateSchema = z.object({
  phase: phaseSchema,
  target: commentTargetSchema,
  body: z.string().min(1),
  author: z.enum(["human", "agent"]).optional(),
  agent: z.string().min(1).optional(),
  status: z.enum(["draft", "queued", "sent", "resolved"]).optional(),
  context: z
    .object({
      phase: phaseSchema,
      selfDev: z.boolean(),
      uiFrozen: z.boolean().optional(),
      urlPath: z.string().optional(),
      targetExcerpt: z.string().optional(),
      viewport: z.object({ width: z.number(), height: z.number() }).optional(),
    })
    .optional(),
});

const commentReplySchema = z.object({
  body: z.string().min(1),
  agent: z.string().min(1).optional(),
});

const commentPatchSchema = z.object({
  body: z.string().min(1).optional(),
  status: z.enum(["draft", "queued", "sent", "resolved"]).optional(),
  resolutionNote: z.string().optional(),
});

const signalEmitSchema = z.object({
  signalTarget: z.enum(["workspace", "self-dev"]).default("workspace"),
  tasks: z.array(
    z.looseObject({
      action: z.string().min(1),
      phase: phaseSchema.optional(),
      target: commentTargetSchema.optional(),
      message: z.string().min(1),
      metadata: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

interface ServerConfig {
  readonly events: EventBus;
  readonly workspaceDir: string;
  readonly port?: number;
  readonly selfDev: boolean;
  readonly assetsDir?: string;
  readonly standaloneExtensions?: StandaloneExtensionBundle | null;
  /** What could not be loaded of `extensions`, which every command says again. */
  readonly extensionFailures?: readonly string[];
  /** Extensions that are already loaded. Without this, the server loads them itself. */
  readonly extensions?: readonly LoadedWorkspaceExtension[];
  /** Replaces `assetsDir` and `standaloneExtensions` with values that rebuilds can change. */
  readonly clientAssets?: ClientAssets;
}

export type ServerOptions = ServerConfig & AtelierInputs;
type ServerInput = ServerConfig &
  ({ readonly useCases: UseCases } | AtelierInputs);

export function createAtelierApp(options: ServerInput): Hono {
  const { workspaceDir, selfDev } = options;
  const useCases = resolveUseCases(options);
  const embedded = getEmbeddedAssets();
  const assets: ClientAssets = options.clientAssets ?? {
    dir: options.assetsDir ?? defaultClientAssetsDir(),
    extensions: options.standaloneExtensions ?? null,
    version: null,
  };

  const app = new Hono();

  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });

  // The branch can change while the web app runs, so every request compares the versions.
  app.use("/api/*", async (_c, next) => {
    await useCases.checkVersions.checkVersions();
    await next();
  });

  // Every route for the content of an initiative names it, so it never changes another one.
  app.use(`${INITIATIVE_ROUTE}/*`, (c, next) =>
    useCases.contentChanges.inInitiative(c.req.param("initiative") ?? "", next),
  );
  const own = new Hono();
  /** The path can have the id or the local name of the initiative. */
  const here = async (c: Context) => {
    const name = c.req.param("initiative") ?? "";
    const found = await useCases.manageInitiatives.findInitiative(name);
    if (!found) throw new InitiativeNotFoundError(name);
    return found;
  };

  const compressResponse = compress();
  app.use("/assets/*", compressResponse);
  app.use(INITIATIVE_ROUTE, compressResponse);
  app.use("/api/docs", compressResponse);

  app.onError((err, c) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof WorkspaceVersionError) {
      const { headline, prompt } = err;
      return c.json({ error: headline, versionsDiffer: true, prompt }, 503);
    }
    if (err instanceof NoInitiativeError) {
      return c.json({ error: msg, noInitiative: true }, 404);
    }
    if (err instanceof InitiativeNotFoundError) {
      return c.json({ error: msg, initiativeNotFound: true }, 404);
    }
    if (err instanceof InitiativeIdError || err instanceof RecordIdError) {
      return c.json({ error: msg, idProblem: true }, 400);
    }
    if (err instanceof RevisionConflictError) {
      return c.json({ error: msg, currentRevision: err.currentRevision }, 409);
    }
    return c.json({ error: msg }, 400);
  });

  // --- Core HTML & Static Assets ---
  const renderHtml = (nonce: string) => {
    const hasExtJs = Boolean(assets.extensions?.js);
    const hasExtCss = Boolean(assets.extensions?.css);
    return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="A workspace for people and agents to plan, review, and track software work." />
    <meta name="robots" content="noindex" />
    <title>Software Atelier</title>
    <link rel="icon" href="/assets/atelier.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/assets/styles.css" />
    ${hasExtCss ? '<link rel="stylesheet" href="/assets/extensions.css" />' : ""}
  </head>
  <body${hasExtJs ? ' data-extensions-url="/assets/extensions.js"' : ""}>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="/assets/client.js"></script>
  </body>
</html>`;
  };

  app.get("/assets/atelier.svg", (c) =>
    c.body(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#16a8d9" d="M0 0h32v32H0z"/><path fill="none" stroke="#171717" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m6 12 10-5 10 5-10 5zm0 5 10 5 10-5M6 22l10 5 10-5"/></svg>',
      200,
      { "Content-Type": "image/svg+xml" },
    ),
  );

  app.get("/robots.txt", (c) => c.text("User-agent: *\nAllow: /\n"));

  app.get("/assets/client.js.map", async (c) => {
    c.header("Cache-Control", "no-store");
    if (embedded) {
      return c.body(embedded.clientSourceMap, 200, {
        "Content-Type": "application/json",
      });
    }
    const file = Bun.file(join(assets.dir, "client.js.map"));
    if (!(await file.exists())) return c.text("Not Found", 404);
    return c.body(file.stream(), 200, {
      "Content-Type": "application/json",
    });
  });

  app.get("/assets/client.js", async (c) => {
    c.header("Content-Type", "application/javascript; charset=utf-8");
    c.header("Cache-Control", "no-store");
    if (embedded) return c.body(embedded.clientJs);
    const file = Bun.file(join(assets.dir, "client.js"));
    if (!(await file.exists())) return c.text("client.js not built", 404);
    return c.body(await file.text());
  });

  app.get("/assets/styles.css", async (c) => {
    c.header("Content-Type", "text/css; charset=utf-8");
    c.header("Cache-Control", "no-store");
    if (embedded) return c.body(embedded.stylesCss);
    const file = Bun.file(join(assets.dir, "styles.css"));
    if (!(await file.exists())) return c.text("styles.css not built", 404);
    return c.body(await file.text());
  });

  app.get("/assets/extensions.js", (c) => {
    if (!assets.extensions?.js) return c.text("", 404);
    c.header("Content-Type", "application/javascript; charset=utf-8");
    c.header("Cache-Control", "no-store");
    return c.body(assets.extensions.js);
  });

  app.get("/assets/extensions.css", (c) => {
    if (!assets.extensions?.css) return c.text("", 404);
    c.header("Content-Type", "text/css; charset=utf-8");
    c.header("Cache-Control", "no-store");
    return c.body(assets.extensions.css);
  });

  // --- The workspace ---

  app.get("/api/docs", (c) => c.json(scanDocsExplorer(workspaceDir)));

  app.get("/api/initiatives", async (c) =>
    c.json(
      await useCases.store.readTogether(async () => ({
        openInitiativeId:
          await useCases.manageInitiatives.getOpenInitiativeId(),
        initiatives: await useCases.manageInitiatives.listInitiatives(),
        refusedInitiatives:
          await useCases.manageInitiatives.listRefusedInitiatives(),
        playbooks: await useCases.listContributions.listPlaybooks(),
      })),
    ),
  );

  app.post("/api/initiatives", async (c) => {
    const body = (await c.req.json()) as {
      title: string;
      goal?: string;
      playbookId?: string;
      id?: string;
    };
    return c.json(await useCases.manageInitiatives.createInitiative(body), 201);
  });

  // The controllers keep the names of what they save in the password store here.
  app.get("/api/saved-keys", async (c) =>
    c.json({
      folder: await realpath(options.workspaceDir),
      deleted: await useCases.manageKeys.listKeysOfDeleted(),
    } satisfies Omit<SavedKeys, "initiative">),
  );

  app.post("/api/saved-keys", async (c) => {
    const { initiative, remove } = deletedKeysSchema.parse(await c.req.json());
    await useCases.manageKeys.forgetKeysOfDeleted(initiative, remove);
    return c.json({ ok: true });
  });

  // --- One initiative, below `/api/initiatives/<id>` ---

  own.get("/", async (c) => {
    const snap = await useCases.readSnapshot.getSnapshot();
    return c.json({
      ...snap,
      selfDev,
      workspaceDir: resolve(workspaceDir),
    });
  });

  own.get("/outline", async (c) =>
    c.json(await useCases.readContent.getOutline()),
  );

  own.get("/validation", async (c) =>
    c.json(await useCases.validate.validateInitiative()),
  );

  own.get("/search", async (c) => {
    const q = c.req.query("q") ?? "";
    const docs = scanDocsExplorer(workspaceDir);
    const kindsRaw = c.req.query("kinds");
    const limitRaw = c.req.query("limit");
    const scopeRaw = c.req.query("scope");
    const pathQ = c.req.query("path");
    const phaseQ = c.req.query("phase");
    const pageQ = c.req.query("page");
    const treeQ = c.req.query("tree");
    const colQ = c.req.query("collection");
    const filter: SearchScopeFilter = {
      ...(scopeRaw === "all" || scopeRaw === "docs" || scopeRaw === "workspace"
        ? { scope: scopeRaw }
        : {}),
      ...(pathQ ? { pathPrefix: pathQ } : {}),
      ...(phaseQ ? { phase: phaseQ } : {}),
      ...(pageQ ? { pageSlug: pageQ } : {}),
      ...(treeQ ? { subtreeSlug: treeQ } : {}),
      ...(colQ ? { collection: colQ } : {}),
      ...(kindsRaw
        ? {
            kinds: kindsRaw
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean) as SearchRecordKind[],
          }
        : {}),
      ...(limitRaw ? { limit: Number(limitRaw) } : {}),
    };
    const result = await useCases.search.search(q, filter, docs);
    return c.json({ query: q, filter, ...result });
  });

  own.get("/saved-keys", async (c) => {
    const { localName } = await here(c);
    return c.json({
      localName,
      names: await useCases.manageKeys.listSavedKeys(localName),
    } satisfies SavedKeys["initiative"]);
  });

  own.post("/saved-keys", async (c) => {
    const change = savedKeysSchema.parse(await c.req.json());
    await useCases.manageKeys.changeSavedKeys(
      (await here(c)).localName,
      change,
    );
    return c.json({ ok: true });
  });

  own.post("/open", async (c) =>
    c.json(await useCases.manageInitiatives.openInitiative((await here(c)).id)),
  );

  own.delete("/", async (c) => {
    await useCases.manageInitiatives.deleteInitiative((await here(c)).id);
    return c.json({ ok: true });
  });

  own.patch("/", async (c) => {
    const body = initiativePatchSchema.parse(await c.req.json());
    const patch: {
      title?: string;
      goal?: string;
      enabledPhases?: readonly PhaseId[];
      agentLimitPerDay?: number | null;
    } = {};
    if (body.agentLimitPerDay !== undefined)
      patch.agentLimitPerDay = body.agentLimitPerDay;
    if (body.title !== undefined) patch.title = body.title;
    if (body.goal !== undefined) patch.goal = body.goal;
    if (body.enabledPhases !== undefined)
      patch.enabledPhases = body.enabledPhases;
    return c.json(await useCases.manageInitiatives.updateInitiative(patch));
  });

  // Pages (Core)
  own.post("/pages", async (c) => {
    const parsed = pageUpsertSchema.parse(await c.req.json());
    const saved = await useCases.savePage.upsertPage({
      slug: parsed.slug,
      phase: parsed.phase,
      ...(parsed.pageType ? { pageType: parsed.pageType as PageType } : {}),
      ...(parsed.order !== undefined ? { order: parsed.order } : {}),
      ...(parsed.parentSlug !== undefined
        ? { parentSlug: parsed.parentSlug }
        : {}),
      ...(parsed.dependsOn ? { dependsOn: parsed.dependsOn } : {}),
      title: parsed.title,
      summary: parsed.summary,
      ...(parsed.guidance !== undefined ? { guidance: parsed.guidance } : {}),
      body: parsed.body,
      ...ifMatch(c),
    });
    return c.json(saved);
  });

  own.patch("/pages/:slug/move", async (c) => {
    const body = pageMoveSchema.parse(await c.req.json());
    const moved = await useCases.savePage.movePage({
      slug: c.req.param("slug"),
      phase: body.phase,
      ...(body.parentSlug !== undefined ? { parentSlug: body.parentSlug } : {}),
      ...(body.order !== undefined ? { order: body.order } : {}),
    });
    return c.json(moved);
  });

  own.delete("/pages/:slug", async (c) => {
    await useCases.savePage.deletePage(c.req.param("slug"));
    return c.json({ ok: true });
  });

  // Comments (Core)
  own.post("/comments", async (c) => {
    const parsed = commentCreateSchema.parse(await c.req.json());
    const comment = await useCases.comments.addComment({
      phase: parsed.phase,
      target: parsed.target as CommentTarget,
      body: parsed.body,
      ...(parsed.author ? { author: parsed.author } : {}),
      ...(parsed.agent ? { agent: parsed.agent } : {}),
      ...(parsed.status ? { status: parsed.status } : {}),
      ...(parsed.context
        ? {
            context: {
              phase: parsed.context.phase,
              selfDev: parsed.context.selfDev,
              ...(parsed.context.uiFrozen !== undefined
                ? { uiFrozen: parsed.context.uiFrozen }
                : {}),
              ...(parsed.context.urlPath !== undefined
                ? { urlPath: parsed.context.urlPath }
                : {}),
              ...(parsed.context.targetExcerpt !== undefined
                ? { targetExcerpt: parsed.context.targetExcerpt }
                : {}),
              ...(parsed.context.viewport !== undefined
                ? { viewport: parsed.context.viewport }
                : {}),
            },
          }
        : {}),
    });
    return c.json(comment, 201);
  });

  own.post("/comments/:id/reply", async (c) => {
    const { agent, body } = commentReplySchema.parse(await c.req.json());
    const comment = await useCases.comments.replyToComment(c.req.param("id"), {
      body,
      ...(agent ? { agent } : {}),
    });
    return c.json(comment, 201);
  });

  own.patch("/comments/:id", async (c) => {
    const parsed = commentPatchSchema.parse(await c.req.json());
    const patch: {
      body?: string;
      status?: "draft" | "queued" | "sent" | "resolved";
      resolutionNote?: string;
    } = {};
    if (parsed.body !== undefined) patch.body = parsed.body;
    if (parsed.status !== undefined) patch.status = parsed.status;
    if (parsed.resolutionNote !== undefined)
      patch.resolutionNote = parsed.resolutionNote;
    return c.json(
      await useCases.comments.updateComment(c.req.param("id"), patch),
    );
  });

  own.delete("/comments/:id", async (c) => {
    await useCases.comments.deleteComment(c.req.param("id"));
    return c.json({ ok: true });
  });

  own.post("/comments/send", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      signalTarget?: SignalTarget;
    };
    const sig = await useCases.comments.sendQueuedComments(
      body.signalTarget ?? "workspace",
    );
    return c.json({ signal: sig });
  });

  // Signals & Inbox (Core)
  own.post("/signals", async (c) => {
    const parsed = signalEmitSchema.parse(await c.req.json());
    const sig = await useCases.sendSignal.send({
      signalTarget: parsed.signalTarget as SignalTarget,
      tasks: parsed.tasks as unknown as readonly NewTask[],
    });
    return c.json(sig, 201);
  });

  own.post("/signals/:id/send-again", async (c) => {
    const { taskIds, agent } = z
      .object({
        taskIds: z.array(z.string()).optional(),
        agent: z.string().optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(
      await useCases.sendSignal.sendAgain(c.req.param("id"), taskIds, agent),
      201,
    );
  });

  own.post("/signals/:id/agent", async (c) => {
    const { taskId, agent } = z
      .object({ taskId: z.string(), agent: z.string() })
      .parse(await c.req.json());
    return c.json(
      await useCases.sendSignal.chooseTaskAgent(
        c.req.param("id"),
        taskId,
        agent,
      ),
    );
  });

  own.patch("/external-agents/:id", async (c) => {
    const { name, roles } = z
      .object({ name: z.string(), roles: z.array(z.string()) })
      .parse(await c.req.json());
    await useCases.manageExternalAgents.changeExternalAgent(c.req.param("id"), {
      name,
      roles,
    });
    return c.json({ ok: true });
  });

  own.delete("/external-agents/:id", async (c) => {
    await useCases.manageExternalAgents.forgetExternalAgent(c.req.param("id"));
    return c.json({ ok: true });
  });

  own.post("/comments/:id/send-again", async (c) => {
    const { agent } = z
      .object({ agent: z.string().optional() })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(
      await useCases.sendSignal.sendCommentAgain(c.req.param("id"), agent),
      201,
    );
  });

  own.post("/signals/:id/release", async (c) => {
    return c.json(await useCases.claimTasks.release(c.req.param("id")));
  });

  own.post("/signals/:id/cancel", async (c) => {
    const { taskId } = z
      .object({ taskId: z.string().optional() })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.sendSignal.cancel(c.req.param("id"), taskId));
  });

  own.put("/roles/:id/settings", async (c) => {
    const roleId = c.req.param("id");
    const { shared, personal } = saveRoleSettingsSchema.parse(
      await c.req.json(),
    );
    await useCases.manageRoles.changeSharedSettings([roleId], () => shared);
    await useCases.manageRoles.savePersonalSettings(roleId, personal);
    return c.json({ ok: true });
  });

  own.post("/inbox/read", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { id?: string };
    await useCases.manageInbox.markRead(body.id);
    return c.json({ ok: true });
  });

  own.delete("/inbox/:id", async (c) => {
    await useCases.manageInbox.delete(c.req.param("id"));
    return c.json({ ok: true });
  });

  own.delete("/inbox", async (c) => {
    await useCases.manageInbox.clear();
    return c.json({ ok: true });
  });

  // Drift, Archive & Impact (Core)
  own.post("/reconcile", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      ids?: readonly string[];
    };
    return c.json(await useCases.reconcile.markArtifactsReconciled(body.ids));
  });

  own.post("/iterations/close", async (c) => {
    const { summary, pages } = z
      .object({
        summary: z.string().optional(),
        pages: z.array(z.string()).optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.closeIteration.closeIteration(summary, pages));
  });

  app.route(INITIATIVE_ROUTE, own);

  // SPA fallback via notFound so Playbook/Extension routes mounted at `/api/initiatives/<id>/` always match first
  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: `Not found: ${c.req.path}` }, 404);
    }
    if (c.req.method === "GET" && parseAddress(c.req.path)) {
      const nonce = randomBytes(18).toString("base64");
      c.header("Cache-Control", "no-store");
      c.header(
        "Content-Security-Policy",
        `script-src 'nonce-${nonce}' 'strict-dynamic'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
      );
      c.header("Cross-Origin-Opener-Policy", "same-origin");
      c.header("X-Frame-Options", "DENY");
      if (new URL(c.req.url).protocol === "https:") {
        c.header("Strict-Transport-Security", "max-age=86400");
      }
      return c.html(renderHtml(nonce));
    }
    return c.text("Not Found", 404);
  });

  return app;
}

export async function createAtelierAppWithExtensions(
  options: ServerInput,
): Promise<{
  readonly app: Hono;
  readonly loadedExtensions: readonly string[];
}> {
  const useCases = resolveUseCases(options);
  const extensions =
    options.extensions ?? (await loadWorkspaceExtensions(options.workspaceDir));
  registerExtensionPlaybooks(useCases.loadPlaybooks, extensions);
  return createAppWithRoutes(options, useCases, extensions);
}

async function createAppWithRoutes(
  options: ServerInput,
  useCases: UseCases,
  extensions: readonly LoadedWorkspaceExtension[],
  reportFailure?: (name: string, err: unknown) => void,
) {
  const embedded = getEmbeddedAssets();
  const standaloneExtensions =
    options.standaloneExtensions ??
    (embedded && !options.clientAssets
      ? await buildStandaloneExtensions({
          workspaceDir: options.workspaceDir,
          tailwindThemeCss: embedded.tailwindThemeCss,
          tailwindUtilitiesCss: embedded.tailwindUtilitiesCss,
          production: true,
        }).catch(() => null)
      : null);
  const app = createAtelierApp({ ...options, useCases, standaloneExtensions });
  const loadedExtensions = await mountContributorRoutes({
    app,
    useCases,
    events: options.events,
    extensions,
    ...(reportFailure ? { reportFailure } : {}),
  });
  return { app, loadedExtensions };
}

/**
 * Publishes `workspace-updated` when workspace files change on disk. Agents write through the CLI
 * in their own process, so the in-memory event bus alone would never tell the browser.
 */
function watchWorkspace(
  workspaceDir: string,
  events: EventBus,
  onExtensionChange: (file: string) => void,
  onChange: () => Promise<void>,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watcher = watch(workspaceDir, { recursive: true }, (_event, file) => {
    // Skip the write lock and the temporary halves of atomic saves.
    if (file && /(\.tmp|write\.lock(-\w+)?)$/.test(String(file))) return;
    const [top, second, third] = String(file ?? "").split(/[\\/]/);
    if (
      top === ".local" &&
      (second === "client-cache" || second?.startsWith("web-app."))
    )
      return;
    // The web app writes the other files there itself, and often.
    if (top === ".local" && second === "agents" && third !== "personal.json")
      return;
    if (file && top === "extensions") {
      if (!/[\\/]node_modules([\\/]|$)/.test(file)) onExtensionChange(file);
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await onChange();
      events.publish({
        type: "workspace-updated",
        at: new Date().toISOString(),
        reason: "filesystem-change",
      });
    }, 80);
  });
  watcher.on("error", (err) => {
    console.error("[atelier] live updates from the CLI stopped:", err);
  });
  return () => {
    clearTimeout(timer);
    watcher.close();
  };
}

/** Says it once in the terminal, and ends the controllers, if the workspace needs an upgrade. */
function watchVersions(
  useCases: UseCases,
  stopControllers: () => void,
): () => Promise<void> {
  let shown: string | undefined;
  return async () => {
    try {
      await useCases.checkVersions.checkVersions();
      if (shown) console.log("[atelier] The workspace can be used again.");
      shown = undefined;
    } catch (err) {
      // Something else, such as a file that Git is writing right now, is not about versions.
      if (!(err instanceof WorkspaceVersionError)) return;
      if (err.message !== shown) console.error(err.message);
      shown = err.message;
      stopControllers();
    }
  };
}

const EXTERNAL_AGENTS_INTERVAL_MS = 3000;

/**
 * Publishes a change when an external agent comes or goes. A listener says often that it is still
 * there, and one that is gone says nothing, so watching its file is not enough.
 */
function watchExternalAgents(useCases: UseCases, events: EventBus): () => void {
  let before: string | undefined;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = JSON.stringify(
        await useCases.manageExternalAgents.listExternalAgents(),
      );
      if (before !== undefined && now !== before) {
        events.publish({
          type: "workspace-updated",
          at: new Date().toISOString(),
          reason: "external-agents",
        });
      }
      before = now;
    } catch {
      // The workspace is being changed. The next turn reads it again.
    } finally {
      busy = false;
    }
  };
  void check();
  const timer = setInterval(check, EXTERNAL_AGENTS_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}

type SocketData = AgentsSocketData | EventsSocketData;

const isEvents = (
  ws: ServerWebSocket<SocketData>,
): ws is ServerWebSocket<EventsSocketData> => ws.data.kind === "events";

export async function startAtelierServer(options: ServerInput): Promise<{
  readonly app: Hono;
  readonly server: Bun.Server<SocketData>;
  readonly loadedExtensions: readonly string[];
  readonly close: () => Promise<void>;
}> {
  const registration = await registerWebApp(options.workspaceDir);
  const cleanup: (() => void | Promise<void>)[] = [];
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= (async () => {
      try {
        // The watchers stop first, and the workspace stays reserved until the server has closed.
        for (const stop of cleanup.reverse()) await stop();
      } finally {
        await registration.close();
      }
    })());
  try {
    return await start();
  } catch (error) {
    await close();
    throw error;
  }

  async function start() {
    const core = captureAtelierCode();
    const code = trackWebAppCode(registration.workspace, core);
    const useCases = resolveUseCases(options);
    const extensionFailures = [...(options.extensionFailures ?? [])];
    const reportFailure = (name: string, error: unknown) => {
      const text = extensionFailureText(name, error);
      extensionFailures.push(text);
      console.error(text);
    };
    // An initiative can use the Playbook of an extension, so load them before opening it.
    const extensions =
      options.extensions ??
      (await loadWorkspaceExtensions(options.workspaceDir, reportFailure));
    code.captureImports();
    registerExtensionPlaybooks(
      useCases.loadPlaybooks,
      extensions,
      reportFailure,
    );
    const client = await createLiveClientAssets(options, options.events);
    cleanup.push(client.close);
    const { app, loadedExtensions } = await createAppWithRoutes(
      { ...options, clientAssets: client.assets },
      useCases,
      extensions,
      reportFailure,
    );
    code.captureImports();
    const commandSession = crypto.randomUUID();
    const handleCommand = commandRoute({
      workspaceDir: registration.workspace,
      useCases,
      session: commandSession,
      codeChanged: () => code.status().changed,
      extensionFailures,
    });
    const handleExport = exportRoute({
      workspaceDir: options.workspaceDir,
      useCases,
      session: commandSession,
      codeChanged: () => code.status().changed,
      extensionFailures,
    });
    const handleListen = listenRoute({
      useCases,
      session: commandSession,
      codeChanged: () => code.status().changed,
      extensionFailures,
    });
    const agents = createAgentHub({
      ...options,
      useCases,
      extensions,
      code: core.fingerprint,
    });
    cleanup.push(agents.close);
    // Only the agents code gets the sockets that it opened itself.
    const ofAgents = (ws: ServerWebSocket<SocketData>) =>
      ws as ServerWebSocket<AgentsSocketData>;
    const server = bindWebApp(options.port, (port) =>
      Bun.serve<SocketData>({
        hostname: LOCAL_ADDRESS,
        port,
        fetch: (request, bunServer) => {
          const rejected = rejectNonLocalRequest(request);
          if (rejected) return rejected;
          const { pathname } = new URL(request.url);
          if (request.method === "GET" && pathname === WEB_APP_PATH) {
            code.captureImports();
            return Response.json(
              {
                workspace: registration.workspace,
                code: code.status(),
                commandSession,
              },
              {
                headers: { "Cache-Control": "no-store" },
              },
            );
          }
          if (request.method === "POST" && pathname === COMMAND_PATH) {
            // An operation can take longer than a connection may be idle.
            bunServer.timeout(request, 0);
            return handleCommand(request).finally(code.captureImports);
          }
          if (request.method === "POST" && pathname === EXPORT_PATH) {
            // Building the code for the browser can take long.
            bunServer.timeout(request, 0);
            return handleExport(request).finally(code.captureImports);
          }
          if (request.method === "POST" && pathname === LISTEN_PATH) {
            return handleListen(request).finally(code.captureImports);
          }
          if (pathname === EVENTS_PATH) {
            return bunServer.upgrade(request, { data: { kind: "events" } })
              ? undefined
              : new Response("Expected a WebSocket", { status: 426 });
          }
          const upgraded = agents.upgrade(
            request,
            bunServer as Bun.Server<AgentsSocketData>,
          );
          if (upgraded !== null) return upgraded;
          const response = app.fetch(request, bunServer);
          // A route may import a module the first time it runs. Remember it before reporting
          // changes rather than establishing its baseline at the next discovery request.
          if (!pathname.startsWith("/api/")) return response;
          return Promise.resolve(response).finally(code.captureImports);
        },
        websocket: {
          maxPayloadLength: agents.websocket.maxPayloadLength,
          open: (ws) => {
            if (isEvents(ws))
              openEvents(ws, options.events, client.assets.version);
            else void agents.websocket.open?.(ofAgents(ws));
          },
          message: (ws, message) => {
            if (!isEvents(ws))
              void agents.websocket.message?.(ofAgents(ws), message);
          },
          close: (ws, code, reason) => {
            if (isEvents(ws)) ws.data.unsubscribe?.();
            else void agents.websocket.close?.(ofAgents(ws), code, reason);
          },
        },
        idleTimeout: 120,
      }),
    );
    cleanup.push(async () => {
      agents.beginClose();
      await server.stop(true);
    });
    await registration.publish(server.url.origin);
    cleanup.push(
      watchWorkspace(
        options.workspaceDir,
        options.events,
        client.rebuild,
        watchVersions(useCases, agents.stopControllers),
      ),
    );
    cleanup.push(watchExternalAgents(useCases, options.events));
    return { app, server, loadedExtensions, close };
  }
}

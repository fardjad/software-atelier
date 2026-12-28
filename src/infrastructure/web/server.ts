import { randomBytes } from "node:crypto";
import { watch } from "node:fs";
import { mkdir, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ServerWebSocket } from "bun";
import { type Context, Hono } from "hono";
import { compress } from "hono/compress";
import { z } from "zod";
import type { AtelierService } from "../../application/atelier-service.ts";
import {
  InitiativeIdError,
  InitiativeNotFoundError,
  NoInitiativeError,
} from "../../application/initiative-errors.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";
import { saveRoleSettingsSchema } from "../../application/role-settings.ts";
import { WorkspaceVersionError } from "../../application/upgrade-gate.ts";
import { getEmbeddedAssets } from "../../embedded-assets.ts";
import {
  type CommentTarget,
  type NewTask,
  type PageType,
  type PhaseId,
  type RecordedMeasure,
  RevisionConflictError,
  type SearchRecordKind,
  type SearchScopeFilter,
  type SignalTarget,
} from "../../model/index.ts";
import { type AgentsSocketData, createAgentHub } from "../agents/hub.ts";
import type { SavedKeys } from "../agents/project-keys.ts";
import { scanDocsExplorer } from "../docs/filesystem-docs-scanner.ts";
import {
  buildStandaloneExtensions,
  type StandaloneExtensionBundle,
} from "../extensions/standalone-extension-builder.ts";
import {
  type LoadedWorkspaceExtension,
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
  registerWorkspaceServerExtensions,
} from "../extensions/workspace-extensions.ts";
import { parseNavigationUrl } from "./client/navigation.ts";
import { INITIATIVE_HEADER } from "./client/shown-initiative.ts";
import {
  type ClientAssets,
  createLiveClientAssets,
  defaultClientAssetsDir,
} from "./client-assets.ts";
import {
  EVENTS_PATH,
  type EventsSocketData,
  openEvents,
} from "./live-events.ts";
import { LOCAL_ADDRESS, rejectNonLocalRequest } from "./local-only.ts";

const phaseSchema = z.string().min(1);

const savedKeysSchema = z.object({
  initiative: z.string(),
  add: z.array(z.string()).exactOptional(),
  remove: z.array(z.string()).exactOptional(),
  deleted: z.boolean().exactOptional(),
});

const initiativePatchSchema = z.object({
  title: z.string().min(1).optional(),
  goal: z.string().optional(),
  enabledPhases: z.array(phaseSchema).optional(),
  agentLimitPerDay: z.number().positive().nullable().optional(),
});

/** Reads the optional `If-Match` header as the revision a write is based on. */
function ifMatch(c: Context): { readonly ifRevision?: string } {
  const revision = c.req.header("If-Match");
  return revision ? { ifRevision: revision } : {};
}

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

const impactSaveSchema = z.object({
  summary: z.string().default(""),
  outcome: z
    .enum(["validated", "partial", "not-validated", "insufficient-data"])
    .nullable()
    .optional(),
  recordedMeasures: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      target: z.string().default(""),
      baseline: z.string().optional(),
      timeframe: z.string().optional(),
      dataSource: z.string().optional(),
      extractionTool: z.string().optional(),
      observed: z.string().default(""),
      status: z.enum(["met", "at-risk", "missed", "pending"]),
      evidence: z.string().optional(),
      numericValue: z.number().optional(),
      numericTarget: z.number().optional(),
      unit: z.string().optional(),
    }),
  ),
});

export interface ServerOptions {
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly workspaceDir: string;
  readonly port: number;
  readonly selfDev: boolean;
  readonly assetsDir?: string;
  readonly standaloneExtensions?: StandaloneExtensionBundle | null;
  /** Extensions that are already loaded. Without this, the server loads them itself. */
  readonly extensions?: readonly LoadedWorkspaceExtension[];
  /** Replaces `assetsDir` and `standaloneExtensions` with values that rebuilds can change. */
  readonly clientAssets?: ClientAssets;
}

export function createAtelierApp(options: ServerOptions): Hono {
  const { service, workspaceDir, selfDev } = options;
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
    await service.checkVersions();
    await next();
  });

  // A browser tab names the initiative it shows, so it never changes another one.
  app.use("/api/*", async (c, next) => {
    const initiativeId = c.req.header(INITIATIVE_HEADER);
    if (initiativeId) await service.inInitiative(initiativeId, next);
    else await next();
  });

  const compressResponse = compress();
  app.use("/assets/*", compressResponse);
  app.use("/api/snapshot", compressResponse);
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
    if (err instanceof InitiativeIdError) {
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

  // --- Core API Routes (`/api/*`) ---

  app.get("/api/snapshot", async (c) => {
    const snap = await service.getSnapshot();
    return c.json({
      ...snap,
      selfDev,
      workspaceDir: resolve(workspaceDir),
    });
  });

  app.get("/api/outline", async (c) => c.json(await service.getOutline()));

  app.get("/api/validation", async (c) =>
    c.json(await service.validateInitiative()),
  );

  app.get("/api/docs", (c) => c.json(scanDocsExplorer(workspaceDir)));

  app.get("/api/search", async (c) => {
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
    const result = await service.search(q, filter, docs);
    return c.json({ query: q, filter, ...result });
  });

  // Initiatives & Config
  app.get("/api/initiatives", async (c) =>
    c.json({
      initiatives: await service.listInitiatives(),
      refusedInitiatives: await service.listRefusedInitiatives(),
      playbooks: await service.listPlaybooks(),
    }),
  );

  app.post("/api/initiatives", async (c) => {
    const body = (await c.req.json()) as {
      title: string;
      goal?: string;
      playbookId?: string;
      id?: string;
    };
    return c.json(await service.createInitiative(body), 201);
  });

  // The controllers keep the names of what they save in the password store here.
  app.get("/api/saved-keys", async (c) => {
    const found = await service.findInitiative(c.req.query("initiative") ?? "");
    return c.json({
      folder: await realpath(options.workspaceDir),
      initiative: found && {
        localName: found.localName,
        names: await service.listSavedKeys(found.localName),
      },
      deleted: await service.listKeysOfDeleted(),
    } satisfies SavedKeys);
  });

  app.post("/api/saved-keys", async (c) => {
    const { initiative, add, remove, deleted } = savedKeysSchema.parse(
      await c.req.json(),
    );
    if (deleted) await service.forgetKeysOfDeleted(initiative, remove ?? []);
    else {
      await service.changeSavedKeys(initiative, {
        ...(add ? { add } : {}),
        ...(remove ? { remove } : {}),
      });
    }
    return c.json({ ok: true });
  });

  app.post("/api/initiatives/:id/open", async (c) => {
    const id = c.req.param("id");
    return c.json(await service.openInitiative(id));
  });

  app.delete("/api/initiatives/:id", async (c) => {
    await service.deleteInitiative(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.patch("/api/config", async (c) => {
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
    return c.json(await service.updateInitiative(patch));
  });

  // Pages (Core)
  app.post("/api/pages", async (c) => {
    const parsed = pageUpsertSchema.parse(await c.req.json());
    const saved = await service.upsertPage({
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

  app.patch("/api/pages/:slug/move", async (c) => {
    const body = pageMoveSchema.parse(await c.req.json());
    const moved = await service.movePage({
      slug: c.req.param("slug"),
      phase: body.phase,
      ...(body.parentSlug !== undefined ? { parentSlug: body.parentSlug } : {}),
      ...(body.order !== undefined ? { order: body.order } : {}),
    });
    return c.json(moved);
  });

  app.delete("/api/pages/:slug", async (c) => {
    await service.deletePage(c.req.param("slug"));
    return c.json({ ok: true });
  });

  // Uniform Core Record Collections API (`/api/records/:collection`)
  app.get("/api/records/:collection", async (c) => {
    const collection = c.req.param("collection");
    const phase = c.req.query("phase");
    const records = await service.listRecords(collection, phase);
    return c.json({ collection, records });
  });

  app.get("/api/records/:collection/:id", async (c) => {
    const rec = await service.getRecord(
      c.req.param("collection"),
      c.req.param("id"),
    );
    if (!rec) return c.json({ error: "Record not found" }, 404);
    return c.json(rec);
  });

  app.post("/api/records/:collection", async (c) => {
    const collection = c.req.param("collection");
    const body = (await c.req.json()) as {
      readonly id?: string;
      readonly data?: Readonly<Record<string, unknown>>;
    } & Record<string, unknown>;
    const payload =
      body.data && typeof body.data === "object"
        ? (body.data as Record<string, unknown>)
        : body;
    const saved = await service.upsertRecord(
      collection,
      payload,
      typeof body.id === "string" ? body.id : undefined,
      ifMatch(c),
    );
    return c.json(saved);
  });

  app.put("/api/records/:collection/:id", async (c) => {
    const collection = c.req.param("collection");
    const id = c.req.param("id");
    const body = (await c.req.json()) as Record<string, unknown>;
    const payload =
      body.data && typeof body.data === "object"
        ? (body.data as Record<string, unknown>)
        : body;
    const saved = await service.upsertRecord(
      collection,
      payload,
      id,
      ifMatch(c),
    );
    return c.json(saved);
  });

  app.delete("/api/records/:collection/:id", async (c) => {
    const res = await service.deleteRecord(
      c.req.param("collection"),
      c.req.param("id"),
    );
    return c.json({ ok: true, ...res });
  });

  // Comments (Core)
  app.post("/api/comments", async (c) => {
    const parsed = commentCreateSchema.parse(await c.req.json());
    const comment = await service.addComment({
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

  app.post("/api/comments/:id/reply", async (c) => {
    const { agent, body } = commentReplySchema.parse(await c.req.json());
    const comment = await service.replyToComment(c.req.param("id"), {
      body,
      ...(agent ? { agent } : {}),
    });
    return c.json(comment, 201);
  });

  app.patch("/api/comments/:id", async (c) => {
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
    return c.json(await service.updateComment(c.req.param("id"), patch));
  });

  app.delete("/api/comments/:id", async (c) => {
    await service.deleteComment(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/api/comments/flush", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      signalTarget?: SignalTarget;
    };
    const sig = await service.sendQueuedComments(
      body.signalTarget ?? "workspace",
    );
    return c.json({ signal: sig });
  });

  // Signals & Inbox (Core)
  app.post("/api/signals", async (c) => {
    const parsed = signalEmitSchema.parse(await c.req.json());
    const sig = await service.emitSignal({
      signalTarget: parsed.signalTarget as SignalTarget,
      tasks: parsed.tasks as unknown as readonly NewTask[],
    });
    return c.json(sig, 201);
  });

  app.post("/api/signals/:id/send-again", async (c) => {
    const { taskIds, agent } = z
      .object({
        taskIds: z.array(z.string()).optional(),
        agent: z.string().optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(
      await service.sendTasksAgain(c.req.param("id"), taskIds, agent),
      201,
    );
  });

  app.post("/api/signals/:id/agent", async (c) => {
    const { taskId, agent } = z
      .object({ taskId: z.string(), agent: z.string() })
      .parse(await c.req.json());
    return c.json(
      await service.chooseTaskAgent(c.req.param("id"), taskId, agent),
    );
  });

  app.patch("/api/external-agents/:id", async (c) => {
    const { name, roles } = z
      .object({ name: z.string(), roles: z.array(z.string()) })
      .parse(await c.req.json());
    await service.changeExternalAgent(c.req.param("id"), {
      name,
      roles,
    });
    return c.json({ ok: true });
  });

  app.delete("/api/external-agents/:id", async (c) => {
    await service.forgetExternalAgent(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/api/comments/:id/send-again", async (c) => {
    const { agent } = z
      .object({ agent: z.string().optional() })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(
      await service.sendCommentAgain(c.req.param("id"), agent),
      201,
    );
  });

  app.post("/api/signals/:id/release", async (c) => {
    return c.json(await service.releaseSignal(c.req.param("id")));
  });

  app.post("/api/signals/:id/cancel", async (c) => {
    const { taskId } = z
      .object({ taskId: z.string().optional() })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(await service.cancelSignal(c.req.param("id"), taskId));
  });

  app.put("/api/role-settings/:id", async (c) => {
    const roleId = c.req.param("id");
    const { shared, personal } = saveRoleSettingsSchema.parse(
      await c.req.json(),
    );
    await service.changeSharedSettings([roleId], () => shared);
    await service.savePersonalSettings(roleId, personal);
    return c.json({ ok: true });
  });

  app.post("/api/inbox/read", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { id?: string };
    await service.markInboxRead(body.id);
    return c.json({ ok: true });
  });

  app.delete("/api/inbox/:id", async (c) => {
    await service.deleteInboxItem(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.delete("/api/inbox", async (c) => {
    await service.clearInbox();
    return c.json({ ok: true });
  });

  // Drift, Archive & Impact (Core)
  app.post("/api/reconcile", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      ids?: readonly string[];
    };
    return c.json(await service.markArtifactsReconciled(body.ids));
  });

  app.post("/api/iterations/close", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { summary?: string };
    return c.json(await service.closeIteration(body.summary));
  });

  app.post("/api/impact", async (c) => {
    const parsed = impactSaveSchema.parse(await c.req.json());
    return c.json(
      await service.saveImpact({
        summary: parsed.summary,
        ...(parsed.outcome ? { outcome: parsed.outcome } : {}),
        recordedMeasures: parsed.recordedMeasures as readonly RecordedMeasure[],
      }),
    );
  });

  // SPA fallback via notFound so Playbook/Extension routes mounted at `/api/ext/<namespace>/*` always match first
  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: `Not found: ${c.req.path}` }, 404);
    }
    if (c.req.method === "GET" && parseNavigationUrl(c.req.path)) {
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
  options: ServerOptions,
): Promise<{
  readonly app: Hono;
  readonly loadedExtensions: readonly string[];
}> {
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
  const extensions =
    options.extensions ?? (await loadWorkspaceExtensions(options.workspaceDir));
  registerExtensionPlaybooks(options.service, extensions);
  const app = createAtelierApp({ ...options, standaloneExtensions });
  const loadedExtensions = await registerWorkspaceServerExtensions({
    app,
    service: options.service,
    events: options.events,
    extensions,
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
    if (top === ".local" && second === "client-cache") return;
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
  service: AtelierService,
  stopControllers: () => void,
): () => Promise<void> {
  let shown: string | undefined;
  return async () => {
    try {
      await service.checkVersions();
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
function watchExternalAgents(
  service: AtelierService,
  events: EventBus,
): () => void {
  let before: string | undefined;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = JSON.stringify(await service.listExternalAgents());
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

export async function startAtelierServer(options: ServerOptions): Promise<{
  readonly app: Hono;
  readonly server: Bun.Server<SocketData>;
  readonly loadedExtensions: readonly string[];
  readonly close: () => Promise<void>;
}> {
  // A new workspace has no folder yet, and nothing could be watched.
  await mkdir(options.workspaceDir, { recursive: true });
  // An initiative can use the Playbook of an extension, so load them before opening it.
  const extensions =
    options.extensions ?? (await loadWorkspaceExtensions(options.workspaceDir));
  registerExtensionPlaybooks(options.service, extensions);
  const client = await createLiveClientAssets(options, options.events);
  const { app, loadedExtensions } = await createAtelierAppWithExtensions({
    ...options,
    extensions,
    clientAssets: client.assets,
  });
  const agents = createAgentHub({ ...options, extensions });
  // Only the agents code gets the sockets that it opened itself.
  const ofAgents = (ws: ServerWebSocket<SocketData>) =>
    ws as ServerWebSocket<AgentsSocketData>;
  const server = Bun.serve<SocketData>({
    hostname: LOCAL_ADDRESS,
    port: options.port,
    fetch: (request, bunServer) => {
      const rejected = rejectNonLocalRequest(request);
      if (rejected) return rejected;
      if (new URL(request.url).pathname === EVENTS_PATH) {
        return bunServer.upgrade(request, { data: { kind: "events" } })
          ? undefined
          : new Response("Expected a WebSocket", { status: 426 });
      }
      const upgraded = agents.upgrade(
        request,
        bunServer as Bun.Server<AgentsSocketData>,
      );
      return upgraded === null ? app.fetch(request, bunServer) : upgraded;
    },
    websocket: {
      maxPayloadLength: agents.websocket.maxPayloadLength,
      open: (ws) => {
        if (isEvents(ws)) openEvents(ws, options.events, client.assets.version);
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
  });
  const stopWatching = watchWorkspace(
    options.workspaceDir,
    options.events,
    client.rebuild,
    watchVersions(options.service, agents.stopControllers),
  );
  const stopAgentWatch = watchExternalAgents(options.service, options.events);
  return {
    app,
    server,
    loadedExtensions,
    close: async () => {
      stopWatching();
      stopAgentWatch();
      client.close();
      agents.close();
      await server.stop(true);
    },
  };
}

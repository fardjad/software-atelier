import { randomBytes } from "node:crypto";
import { dirname, resolve } from "node:path";
import type { ServerWebSocket } from "bun";
import { type Context, Hono } from "hono";
import { compress } from "hono/compress";
import { z } from "zod";
import {
  AccessDeniedError,
  type Caller,
} from "../../application/access/index.ts";
import {
  roleToolsSchema,
  saveRoleSettingsSchema,
} from "../../application/agents/index.ts";
import {
  InitiativeIdError,
  InitiativeNotFoundError,
  NoInitiativeError,
  RecordIdError,
  WorkspaceVersionError,
} from "../../application/workspace/index.ts";
import {
  type CommentTarget,
  type Need,
  type NewTask,
  type PageType,
  type PhaseId,
  RevisionConflictError,
  type SearchRecordKind,
  type SearchScopeFilter,
  type SignalTarget,
} from "../../model/index.ts";
import {
  resolveDocsDir,
  scanDocsExplorer,
} from "../adapters/docs/filesystem-docs-scanner.ts";
import type { EventBus } from "../adapters/events/event-bus.ts";
import type { LoadedWorkspaceExtension } from "../adapters/extensions/workspace-extensions.ts";
import { DISK, type Disk } from "../adapters/persistence/disk.ts";
import { readProjectFile } from "../adapters/project-files.ts";
import { ACCESS_PAGE, roleListsChangeSchema } from "../protocol/access.ts";
import { COMMAND_PATH } from "../protocol/commands.ts";
import { EXPORT_PATH } from "../protocol/export.ts";
import {
  EXTENSIONS_PATH,
  type ExtensionsAnswer,
} from "../protocol/extensions.ts";
import { ALLOW_PAGE } from "../protocol/keys.ts";
import { LISTEN_PATH } from "../protocol/listener.ts";
import type { SavedKeys } from "../protocol/saved-keys.ts";
import { SERVER_PATH, type ServerStatus } from "../protocol/server.ts";
import { SSO_CALLBACK_PATH } from "../protocol/sso.ts";
import { accountPlace } from "../shared/access.ts";
import {
  type AtelierInputs,
  resolveUseCases,
  type UseCases,
} from "../shared/atelier.ts";
import { captureAtelierCode } from "../shared/code-version.ts";
import { extensionApprovals } from "../shared/extension-approvals.ts";
import { parseAddress } from "../shared/navigation.ts";
import { ownSystem, serveCommand } from "../shared/shell-quote.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";
import { addAccessRoutes } from "./access-routes.ts";
import { createAnswerWithChanges } from "./changes-since.ts";
import {
  type ClientAssets,
  type ClientFiles,
  createClientAssets,
  createLiveClientAssets,
} from "./client-assets.ts";
import { commandRoute } from "./command-route.ts";
import {
  INITIATIVE_ROUTE,
  ifMatch,
  mountContributorRoutes,
  type OwnRouters,
} from "./contributor-routes.ts";
import { exportRoute } from "./export-route.ts";
import { ExtensionHost } from "./extension-host.ts";
import {
  checkEverywhere,
  checkKey,
  checkRequest,
  enterInitiative,
  Gate,
  keyIn,
  type LoginPlace,
  RefusedError,
  refusal,
} from "./gate.ts";
import { type AgentsSocketData, createAgentHub } from "./hub.ts";
import { addKeyRoutes } from "./key-routes.ts";
import { watchKeys } from "./key-watch.ts";
import { listenRoute } from "./listen-route.ts";
import {
  EVENTS_PATH,
  type EventsSocketData,
  openEvents,
} from "./live-events.ts";
import { neededBy, needs, SOCKET_NEEDS } from "./needs.ts";
import {
  asSentTo,
  listenOnOwn,
  ownAddresses,
  rejectForeignRequest,
} from "./own-addresses.ts";
import { Presence } from "./presence.ts";
import { trackServerCode } from "./server-code.ts";
import { proofFor } from "./server-proof.ts";
import { bindServer, registerServer } from "./server-registration.ts";
import { type SignInLinks, signInLinks } from "./sign-in-links.ts";
import { addSignInRoutes, browserNameOf } from "./sign-in-routes.ts";
import { type GatedData, gateSockets, type Place } from "./socket-gate.ts";
import { addSsoRoutes } from "./sso-routes.ts";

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
  summary: z.string().optional(),
  guidance: z.string().optional(),
  body: z.string().optional(),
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

const commentsSendSchema = z.object({
  signalTarget: z.enum(["workspace", "self-dev"]).default("workspace"),
  /** Without them, only the comments that whoever asks wrote. */
  read: z
    .array(z.strictObject({ id: z.string(), body: z.string() }))
    .min(1)
    .exactOptional(),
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
  /** Modules of your own program. Without them, those of the workspace that somebody allowed. */
  readonly extensions?: readonly LoadedWorkspaceExtension[];
}

export type ServerOptions = ServerConfig & AtelierInputs;
type ServerInput = ServerConfig &
  ({ readonly useCases: UseCases } | AtelierInputs);

/** What only Atelier itself passes, and not a program that hosts the server. */
interface OwnInput {
  /** Finds out whether the code of this server changed since it started. */
  readonly trackCode?: typeof trackServerCode;
  readonly extensionHost?: ExtensionHost;
  /** Where people and keys are, instead of in your account. */
  readonly login?: LoginPlace;
  /** Where a proxy makes it available to other machines. Links lead there. */
  readonly publicAddress?: string;
  /** Where it listens besides this machine, for a proxy that runs elsewhere. */
  readonly listenAddress?: string;
  /** Everybody was signed out, so nobody can get in without a new link. */
  readonly onNewSigningKey?: () => void;
  readonly timers?: Timers;
}

function extensionHostFor(
  options: ServerInput & OwnInput,
  useCases: UseCases,
): ExtensionHost {
  const { workspaceDir, extensions: modules, extensionHost } = options;
  return (
    extensionHost ??
    new ExtensionHost({
      workspaceDir,
      useCases,
      approvals: extensionApprovals(workspaceDir, options.login),
      modules,
    })
  );
}

/** What the routes need of a running server. */
interface AppParts {
  readonly useCases: UseCases;
  readonly host: ExtensionHost;
  readonly assets: ClientAssets;
  readonly gate: Gate;
  /** Loads what somebody just allowed, and builds its browser code. */
  readonly onAllowed: () => Promise<void>;
}

const assetsFor = (
  { workspaceDir, selfDev, assetsDir, login }: ServerInput & OwnInput,
  host: ExtensionHost,
) => ({
  workspaceDir,
  selfDev,
  clientDir: login?.clientDir,
  ...(assetsDir ? { assetsDir } : {}),
  approvals: host.approvals,
});

function createCoreApp(
  options: ServerInput & Pick<OwnInput, "publicAddress" | "login">,
  parts: AppParts,
): Hono {
  const { workspaceDir, selfDev, login } = options;
  const disk = login?.disk ?? DISK;
  const { useCases, host, assets, onAllowed, gate } = parts;

  const app = new Hono();

  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });

  app.use("*", checkKey(gate, neededBy));
  addSignInRoutes(app, gate);
  addKeyRoutes(app, gate, options.workspaceDir);
  addAccessRoutes(app, gate, useCases, options.publicAddress);
  addSsoRoutes(app, gate);

  // Before the versions are compared, because an upgrade can need what an extension brings.
  app.get(EXTENSIONS_PATH, needs("read"), async (c) => {
    await host.refresh();
    return c.json({
      waiting: host.waiting,
      ...(host.needsRestart ? { restart: serveCommand(workspaceDir) } : {}),
    } satisfies ExtensionsAnswer);
  });

  app.post(`${EXTENSIONS_PATH}/:name/allow`, needs("admin"), async (c) => {
    const { digest } = z
      .object({ digest: z.string() })
      .parse(await c.req.json());
    const by = gate.callerOf(c).holder.key.id;
    await host.approvals.allow(by, c.req.param("name"), digest);
    await onAllowed();
    return c.json({ ok: true });
  });

  // The branch can change while the server runs, so every request compares the versions.
  app.use("/api/*", async (_c, next) => {
    await useCases.checkVersions.checkVersions();
    await next();
  });

  // Every route for the content of an initiative names it, so it never changes another one.
  app.use(`${INITIATIVE_ROUTE}/*`, async (c, next) => {
    // Before any code of a Playbook or an extension sees the request.
    const { localName } = enterInitiative(c, await here(c), neededBy(c));
    await useCases.contentChanges.inInitiative(localName, next);
  });
  const own = new Hono();
  /** Under which name this machine knows the initiative of a request that got through. */
  const localNameIn = async (c: Context) => (await here(c)).localName;
  /** The path can have the id or the local name of the initiative. */
  const here = async (c: Context) => {
    const name = c.req.param("initiative") ?? "";
    const found = await useCases.manageInitiatives.findInitiative(name);
    if (!found) throw new InitiativeNotFoundError(name);
    return found;
  };

  const answerWithChanges = createAnswerWithChanges();
  const compressResponse = compress();
  app.use("/assets/*", compressResponse);
  app.use(INITIATIVE_ROUTE, compressResponse);
  app.use("/api/docs", compressResponse);

  app.onError((err, c) => {
    if (err instanceof RefusedError) return refusal(err);
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof AccessDeniedError) return c.json({ error: msg }, 403);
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
  const signIn = ` data-sign-in="${browserNameOf(gate.access.workspace)}"`;
  const renderHtml = (nonce: string, hasExtensions: boolean) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="A workspace for people and agents to plan, review, and track software work." />
    <meta name="robots" content="noindex" />
    <title>Software Atelier</title>
    <link rel="icon" href="/assets/atelier.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/assets/styles.css" />
  </head>
  <body${signIn}${hasExtensions ? ' data-extensions-url="/assets/extensions.js"' : ""}>
    <div id="root"></div>
    <script type="module" nonce="${nonce}" src="/assets/client.js"></script>
  </body>
</html>`;

  app.get("/assets/atelier.svg", needs("public"), (c) =>
    c.body(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#16a8d9" d="M0 0h32v32H0z"/><path fill="none" stroke="#171717" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m6 12 10-5 10 5-10 5zm0 5 10 5 10-5M6 22l10 5 10-5"/></svg>',
      200,
      { "Content-Type": "image/svg+xml" },
    ),
  );

  app.get("/robots.txt", needs("public"), (c) =>
    c.text("User-agent: *\nAllow: /\n"),
  );

  const addAsset = (
    name: string,
    need: Need,
    type: string,
    read: () => Promise<string | undefined>,
  ) =>
    app.get(`/assets/${name}`, needs(need), async (c) => {
      const text = await read();
      if (text === undefined) return c.text(`There is no ${name}`, 404);
      c.header("Content-Type", `${type}; charset=utf-8`);
      c.header("Cache-Control", "no-store");
      return c.body(text);
    });
  const addClientFile = (name: keyof ClientFiles, type: string) =>
    addAsset(name, "public", type, async () => (await assets.files())[name]);
  addClientFile("client.js", "application/javascript");
  addClientFile("client.js.map", "application/json");
  addClientFile("styles.css", "text/css");
  addAsset(
    "extensions.js",
    "read",
    "application/javascript",
    async () => (await assets.extensions())?.js,
  );
  addAsset(
    "extensions.css",
    "read",
    "text/css",
    async () => (await assets.extensions())?.css,
  );

  // --- The workspace ---

  app.get("/api/docs", needs("read"), (c) =>
    answerWithChanges(c, scanDocsExplorer(workspaceDir, { disk })),
  );

  const openAndOthers = async () => {
    const { manageInitiatives } = useCases;
    const initiatives = await manageInitiatives.listInitiatives();
    const openId = await manageInitiatives.getOpenInitiativeId();
    // Somebody who may not see the open one does not hear of it.
    const isThere = initiatives.some((i) => i.id === openId);
    return { initiatives, openInitiativeId: isThere ? openId : null };
  };

  app.get("/api/initiatives", needs("read"), async (c) =>
    c.json(
      await useCases.store.readTogether(async () => ({
        ...(await openAndOthers()),
        refusedInitiatives:
          await useCases.manageInitiatives.listRefusedInitiatives(),
        playbooks: await useCases.listContributions.listPlaybooks(),
      })),
    ),
  );

  app.post("/api/initiatives", needs("write"), async (c) => {
    checkEverywhere(c);
    const body = (await c.req.json()) as {
      title: string;
      goal?: string;
      playbookId?: string;
      id?: string;
    };
    return c.json(await useCases.manageInitiatives.createInitiative(body), 201);
  });

  // The controllers keep the names of what they save in the password store here.
  app.get("/api/saved-keys", needs("controller"), async (c) =>
    c.json({
      folder: await disk.realPath(options.workspaceDir),
      deleted: await useCases.manageModelKeys.listKeysOfDeleted(),
    } satisfies Omit<SavedKeys, "initiative">),
  );

  app.post("/api/saved-keys", needs("controller"), async (c) => {
    const { initiative, remove } = deletedKeysSchema.parse(await c.req.json());
    await useCases.manageModelKeys.forgetKeysOfDeleted(initiative, remove);
    return c.json({ ok: true });
  });

  // --- One initiative, below `/api/initiatives/<id>` ---

  own.get("/", needs("read"), async (c) => {
    const snap = await useCases.readSnapshot.getSnapshot();
    return answerWithChanges(c, {
      ...snap,
      selfDev,
      workspaceDir: resolve(workspaceDir),
      system: ownSystem(),
      ...(options.publicAddress
        ? { publicAddress: options.publicAddress }
        : {}),
    });
  });

  own.get("/outline", needs("read"), async (c) =>
    c.json(await useCases.readContent.getOutline()),
  );

  own.get("/validation", needs("read"), async (c) =>
    c.json(await useCases.validate.validateInitiative()),
  );

  own.get("/search", needs("read"), async (c) => {
    const q = c.req.query("q") ?? "";
    const docs = scanDocsExplorer(workspaceDir, { disk });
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

  own.get("/saved-keys", needs("controller"), async (c) => {
    const { localName } = await here(c);
    return c.json({
      localName,
      names: await useCases.manageModelKeys.listSavedKeys(localName),
    } satisfies SavedKeys["initiative"]);
  });

  own.post("/saved-keys", needs("controller"), async (c) => {
    const change = savedKeysSchema.parse(await c.req.json());
    await useCases.manageModelKeys.changeSavedKeys(
      (await here(c)).localName,
      change,
    );
    return c.json({ ok: true });
  });

  own.post("/open", needs("read"), async (c) =>
    c.json(await useCases.manageInitiatives.openInitiative((await here(c)).id)),
  );

  own.delete("/", needs("write"), async (c) => {
    await useCases.manageInitiatives.deleteInitiative((await here(c)).id);
    return c.json({ ok: true });
  });

  own.patch("/", needs("write"), async (c) => {
    const body = initiativePatchSchema.parse(await c.req.json());
    const patch: {
      title?: string;
      goal?: string;
      enabledPhases?: readonly PhaseId[];
      agentLimitPerDay?: number | null;
    } = {};
    if (body.agentLimitPerDay !== undefined) {
      checkRequest(c, "admin");
      patch.agentLimitPerDay = body.agentLimitPerDay;
    }
    if (body.title !== undefined) patch.title = body.title;
    if (body.goal !== undefined) patch.goal = body.goal;
    if (body.enabledPhases !== undefined)
      patch.enabledPhases = body.enabledPhases;
    return c.json(await useCases.manageInitiatives.updateInitiative(patch));
  });

  // Pages (Core)
  own.post("/pages", needs("write"), async (c) => {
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
      ...(parsed.summary !== undefined ? { summary: parsed.summary } : {}),
      ...(parsed.guidance !== undefined ? { guidance: parsed.guidance } : {}),
      ...(parsed.body !== undefined ? { body: parsed.body } : {}),
      ...ifMatch(c),
    });
    return c.json(saved);
  });

  own.patch("/pages/:slug/move", needs("write"), async (c) => {
    const body = pageMoveSchema.parse(await c.req.json());
    const moved = await useCases.savePage.movePage({
      slug: c.req.param("slug"),
      phase: body.phase,
      ...(body.parentSlug !== undefined ? { parentSlug: body.parentSlug } : {}),
      ...(body.order !== undefined ? { order: body.order } : {}),
    });
    return c.json(moved);
  });

  // Comments (Core)
  own.post("/comments", needs("comment"), async (c) => {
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

  own.post("/comments/:id/reply", needs("comment"), async (c) => {
    const { agent, body } = commentReplySchema.parse(await c.req.json());
    const comment = await useCases.comments.replyToComment(c.req.param("id"), {
      body,
      ...(agent ? { agent } : {}),
    });
    return c.json(comment, 201);
  });

  own.patch("/comments/:id", needs("comment"), async (c) => {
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

  own.delete("/comments/:id", needs("comment"), async (c) => {
    await useCases.comments.deleteComment(c.req.param("id"));
    return c.json({ ok: true });
  });

  own.post("/comments/send", needs("send-work"), async (c) => {
    const { signalTarget, read } = commentsSendSchema.parse(
      await c.req.json().catch(() => ({})),
    );
    const sig = await useCases.comments.sendQueuedComments(signalTarget, read);
    return c.json({ signal: sig });
  });

  // Signals & Inbox (Core)
  own.post("/signals", needs("send-work"), async (c) => {
    const parsed = signalEmitSchema.parse(await c.req.json());
    const sig = await useCases.sendSignal.send({
      signalTarget: parsed.signalTarget as SignalTarget,
      tasks: parsed.tasks as unknown as readonly NewTask[],
    });
    return c.json(sig, 201);
  });

  own.post("/signals/:id/send-again", needs("send-work"), async (c) => {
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

  own.post("/signals/:id/send-waiting", needs("send-work"), async (c) => {
    const { taskIds } = z
      .object({ taskIds: z.array(z.string()).min(1) })
      .parse(await c.req.json());
    return c.json(
      await useCases.sendSignal.sendWaiting(c.req.param("id"), taskIds),
    );
  });

  own.post("/signals/:id/agent", needs("send-work"), async (c) => {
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

  own.patch("/external-agents/:id", needs("person"), async (c) => {
    const { shared, ...profile } = z
      .object({
        name: z.string(),
        roles: z.array(z.string()),
        shared: z.boolean().default(false),
      })
      .parse(await c.req.json());
    await useCases.manageExternalAgents.changeExternalAgent(c.req.param("id"), {
      ...profile,
      ...(shared ? { shared: true } : {}),
    });
    return c.json({ ok: true });
  });

  own.delete("/external-agents/:id", needs("person"), async (c) => {
    await useCases.manageExternalAgents.forgetExternalAgent(c.req.param("id"));
    return c.json({ ok: true });
  });

  own.post("/comments/:id/send-again", needs("send-work"), async (c) => {
    const { agent } = z
      .object({ agent: z.string().optional() })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(
      await useCases.sendSignal.sendCommentAgain(c.req.param("id"), agent),
      201,
    );
  });

  own.post("/signals/:id/release", needs("send-work"), async (c) => {
    return c.json(await useCases.claimTasks.release(c.req.param("id")));
  });

  own.post("/signals/:id/cancel", needs("send-work"), async (c) => {
    const { taskId } = z
      .object({ taskId: z.string().optional() })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.sendSignal.cancel(c.req.param("id"), taskId));
  });

  own.put("/roles/:id/settings", needs("admin"), async (c) => {
    const roleId = c.req.param("id");
    const { shared, personal } = saveRoleSettingsSchema.parse(
      await c.req.json(),
    );
    await useCases.manageRoles.changeSharedSettings([roleId], () => shared);
    await useCases.manageRoles.savePersonalSettings(roleId, personal);
    return c.json({ ok: true });
  });

  /** Changes what a role may do. An admin who does this in the browser also allows it. */
  own.put("/roles/:id/permissions", needs("admin"), async (c) => {
    const { seen, next } = roleListsChangeSchema.parse(await c.req.json());
    await gate.access.speakForRoles.changeLists(
      gate.callerOf(c).holder.key.id,
      await localNameIn(c),
      c.req.param("id"),
      seen,
      next,
    );
    return c.json({ ok: true });
  });

  /** Allows what the shared file of a role adds. */
  own.post("/roles/:id/allow", needs("admin"), async (c) => {
    const { seen } = z
      .object({ seen: z.array(z.string()) })
      .parse(await c.req.json());
    await gate.access.speakForRoles.allowWaiting(
      gate.callerOf(c).holder.key.id,
      await localNameIn(c),
      c.req.param("id"),
      seen,
    );
    return c.json({ ok: true });
  });

  own.put("/roles/:id/tools", needs("write"), async (c) => {
    const tools = roleToolsSchema.parse(await c.req.json());
    await useCases.manageRoles.changeRoleTools(
      [c.req.param("id")],
      () => tools,
    );
    return c.json({ ok: true });
  });

  own.post("/inbox/read", needs("read"), async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { id?: string };
    await useCases.manageInbox.markRead(body.id);
    return c.json({ ok: true });
  });

  own.delete("/inbox/:id", needs("write"), async (c) => {
    await useCases.manageInbox.delete(c.req.param("id"));
    return c.json({ ok: true });
  });

  own.delete("/inbox", needs("write"), async (c) => {
    await useCases.manageInbox.clear();
    return c.json({ ok: true });
  });

  // Drift and iterations (Core)
  own.post("/reconcile", needs("write"), async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      ids?: readonly string[];
    };
    return c.json(await useCases.reconcile.markArtifactsReconciled(body.ids));
  });

  own.post("/archive", needs("write"), async (c) => {
    const input = z
      .object({
        summary: z.string().exactOptional(),
        pages: z.array(z.string()).exactOptional(),
        reasons: z.record(z.string(), z.string()).exactOptional(),
        basis: z.unknown().optional(),
      })
      .parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.archive.archive(input));
  });

  const basis = z.unknown().optional();
  const toUnarchive = z.union([
    z.object({ pages: z.array(z.string()), basis }),
    z.object({ iteration: z.string(), basis }),
  ]);
  own.post("/unarchive", needs("write"), async (c) => {
    const input = toUnarchive.parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.unarchive.unarchive(input));
  });
  own.post("/unarchive/preview", needs("write"), async (c) => {
    const input = toUnarchive.parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.unarchive.preview(input));
  });

  const toDelete = z.object({
    pages: z.array(z.string()),
    withGroups: z.boolean().optional(),
    ifRevision: z.string().optional(),
    basis,
  });
  own.post("/delete-pages", needs("write"), async (c) => {
    const input = toDelete.parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.deletePages.deletePages(input));
  });
  own.post("/delete-pages/preview", needs("write"), async (c) => {
    const input = toDelete.parse(await c.req.json().catch(() => ({})));
    return c.json(await useCases.deletePages.preview(input));
  });

  app.route(INITIATIVE_ROUTE, own);

  // SPA fallback via notFound so Playbook/Extension routes mounted at `/api/initiatives/<id>/` always match first
  app.notFound(async (c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: `Not found: ${c.req.path}` }, 404);
    }
    const isPage =
      parseAddress(c.req.path) !== null ||
      [ALLOW_PAGE, ACCESS_PAGE].includes(c.req.path);
    if (c.req.method === "GET" && isPage) {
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
      return c.html(renderHtml(nonce, (await assets.extensions()) !== null));
    }
    return c.text("Not Found", 404);
  });

  return app;
}

/** The server for a program that serves it itself, at `address`. */
export async function createAtelierAppWithExtensions(
  options: ServerInput & {
    /** Where people open it, such as `http://localhost:8080`. It answers only there. */
    readonly address: string;
  },
): Promise<{
  readonly app: Hono;
  readonly loadedExtensions: readonly string[];
  /** The links that sign you in. */
  readonly signInLinks: SignInLinks;
}> {
  return createAppWithExtensions(options);
}

/** For tests, which cannot use what is allowed on the machine. */
export async function createAppWithExtensions(
  options: ServerInput & OwnInput & { readonly address?: string },
) {
  const { workspaceDir } = options;
  const address = new URL(options.address ?? "http://localhost").origin;
  const useCases = resolveUseCases(options);
  const host = extensionHostFor(options, useCases);
  await host.load();
  const assets = createClientAssets(
    assetsFor(options, host),
    undefined,
    options.login?.disk,
  );
  const login = options.login ?? accountPlace();
  const gate = await Gate.open(useCases, workspaceDir, login, host);
  const { app, ...rest } = await createAppWithRoutes(options, {
    useCases,
    host,
    assets,
    gate,
  });
  const guarded = new Hono();
  guarded.all(
    "*",
    (c) =>
      rejectForeignRequest(c.req.raw, { address, isLocal: false }) ??
      app.fetch(c.req.raw, c.env),
  );
  return {
    ...rest,
    app: guarded,
    signInLinks: signInLinks(gate.access, { address, workspaceDir }),
  };
}

/** The app with the routes of all Playbooks and extensions, also of those allowed later. */
async function createAppWithRoutes(
  options: ServerInput & Pick<OwnInput, "publicAddress" | "login">,
  parts: Omit<AppParts, "onAllowed">,
  /** Runs after an extension was allowed. */
  afterAllowed: () => Promise<void> = async () => {},
) {
  const { useCases, host, assets } = parts;
  const ownRouters: OwnRouters = new Map();
  let loadedExtensions: readonly string[] = [];
  const create = async (): Promise<Hono> => {
    const next = createCoreApp(options, { ...parts, onAllowed });
    loadedExtensions = await mountContributorRoutes({
      app: next,
      useCases,
      events: options.events,
      readProjectFile: (path) =>
        readProjectFile(
          dirname(options.workspaceDir),
          path,
          options.login?.disk ?? DISK,
        ),
      extensions: host.loaded,
      reportFailure: host.reportFailure,
      ownRouters,
    });
    return next;
  };
  const onAllowed = async () => {
    // An app that has answered takes no more routes, so there is a new one.
    if (await host.load()) current = await create();
    await assets.refresh();
    await afterAllowed();
  };
  let current = await create();
  const app = new Hono();
  app.all("*", (c) => current.fetch(c.req.raw, c.env));
  return { app, loadedExtensions, routes: () => current.routes };
}

/**
 * Publishes `workspace-updated` when workspace files change on disk. Agents write through the CLI
 * in their own process, so the in-memory event bus alone would never tell the browser.
 */
function watchWorkspace(
  disk: Disk,
  workspaceDir: string,
  events: EventBus,
  onExtensionChange: () => void,
  onChange: () => Promise<void>,
  timers: Timers = TIMERS,
): () => void {
  let stopWaiting = () => {};
  let initiatives = new Set<string>();
  const onFile = (file: string | null) => {
    // Skip the write lock and the temporary halves of atomic saves.
    if (file && /(\.tmp|write\.lock(-\w+)?)$/.test(file)) return;
    const [top, second, third] = (file ?? "").split(/[\\/]/);
    if (top === ".local" && second?.startsWith("server.")) return;
    // The server writes the other files there itself, and often.
    if (top === ".local" && second === "agents" && third !== "personal.json")
      return;
    if (file && top === "extensions") {
      if (!/[\\/]node_modules([\\/]|$)/.test(file)) onExtensionChange();
      return;
    }
    if (top === "initiatives" && second) initiatives.add(second);
    stopWaiting();
    stopWaiting = timers.after(80, async () => {
      const changed = [...initiatives];
      initiatives = new Set();
      await onChange();
      events.publish({
        type: "workspace-updated",
        at: new Date().toISOString(),
        reason: "filesystem-change",
        ...(changed.length > 0 ? { initiatives: changed } : {}),
      });
    });
  };
  const stop = disk.watch(workspaceDir, onFile, {
    deep: true,
    onError: (err) =>
      console.error("[atelier] live updates from the CLI stopped:", err),
  });
  return () => {
    stopWaiting();
    stop();
  };
}

/** Publishes a change when the documentation of the project changes, if it has any. */
function watchDocs(
  disk: Disk,
  workspaceDir: string,
  useCases: UseCases,
  events: EventBus,
  timers: Timers = TIMERS,
): () => void {
  const folder = resolveDocsDir(workspaceDir);
  // Watching a folder creates it.
  if (!disk.isFolder(folder)) return () => {};
  let stopWaiting = () => {};
  const stop = disk.watch(
    folder,
    () => {
      stopWaiting();
      stopWaiting = timers.after(80, async () => {
        // Everybody who sees an initiative sees the documentation.
        const all = await useCases.manageInitiatives
          .listInitiatives()
          .catch(() => []);
        events.publish({
          type: "workspace-updated",
          at: new Date().toISOString(),
          reason: "docs",
          initiatives: all.map(({ id }) => id),
        });
      });
    },
    {
      deep: true,
      onError: (err) =>
        console.error("[atelier] live updates of docs/ stopped:", err),
    },
  );
  return () => {
    stopWaiting();
    stop();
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
function watchExternalAgents(
  useCases: UseCases,
  events: EventBus,
  timers: Timers = TIMERS,
): () => void {
  let before: ReadonlyMap<string, string> | undefined;
  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    try {
      const now = new Map(
        Object.entries(
          Object.groupBy(
            await useCases.manageExternalAgents.listExternalAgents(),
            (agent) => agent.initiativeId,
          ),
        ).map(([id, agents]) => [id, JSON.stringify(agents)]),
      );
      const known = before ?? now;
      const initiatives = [...new Set([...known.keys(), ...now.keys()])].filter(
        (id) => known.get(id) !== now.get(id),
      );
      if (initiatives.length > 0) {
        events.publish({
          type: "workspace-updated",
          at: new Date().toISOString(),
          reason: "external-agents",
          initiatives,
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
  return timers.every(EXTERNAL_AGENTS_INTERVAL_MS, check);
}

type SocketData = AgentsSocketData | EventsSocketData;

const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;

const isEvents = (
  ws: ServerWebSocket<SocketData>,
): ws is ServerWebSocket<EventsSocketData> => ws.data.kind === "events";

/** What this machine saved for roles from before they had namespaces. Extensions are loaded now. */
async function moveOldRoleNames(useCases: UseCases): Promise<void> {
  try {
    await useCases.checkVersions.checkVersions();
  } catch {
    // The server shows how to upgrade the workspace, and is started again after that.
    return;
  }
  for (const { id } of await useCases.manageInitiatives.listInitiatives()) {
    await useCases.contentChanges.inInitiative(id, () =>
      useCases.manageRoles.moveOldNames(),
    );
  }
}

export interface RunningServer {
  readonly app: Hono;
  readonly server: Bun.Server<GatedData<SocketData>>;
  readonly loadedExtensions: readonly string[];
  /** The links that sign you in. */
  readonly signInLinks: SignInLinks;
  readonly close: () => Promise<void>;
  /** Ends when the server has closed. If it had to stop by itself, it says why. */
  readonly closed: Promise<Error | null>;
}

export async function startAtelierServer(
  options: ServerInput,
): Promise<RunningServer> {
  return startServer(options);
}

/** For `atelier serve`, which loads the extensions before, and for tests. */
export async function startServer(
  options: ServerInput & OwnInput,
): Promise<RunningServer> {
  const disk = options.login?.disk ?? DISK;
  const registration = await registerServer(options.workspaceDir, disk);
  const cleanup: (() => void | Promise<void>)[] = [];
  let closing: Promise<void> | undefined;
  const { promise: closed, resolve: hasClosed } =
    Promise.withResolvers<Error | null>();
  const close = (problem: Error | null = null) =>
    (closing ??= (async () => {
      try {
        // The watchers stop first, and the workspace stays reserved until the server has closed.
        for (const stop of cleanup.reverse()) await stop();
      } finally {
        await registration.close();
        hasClosed(problem);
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
    const { trackCode = trackServerCode } = options;
    const code = trackCode(registration.workspace, core, {
      disk,
      timers: options.timers,
    });
    cleanup.push(code.close);
    const useCases = resolveUseCases(options);
    // An initiative can use the Playbook of an extension, so load them before opening it.
    const host = extensionHostFor(options, useCases);
    host.watchImports(code.addExtension);
    await host.load();
    code.captureImports();
    const client = await createLiveClientAssets(
      assetsFor(options, host),
      options.events,
      options.timers,
      disk,
    );
    cleanup.push(client.close);
    const gate = await Gate.open(
      useCases,
      registration.workspace,
      options.login ?? accountPlace(),
      host,
    );
    const { app, loadedExtensions } = await createAppWithRoutes(
      options,
      { useCases, host, assets: client.assets, gate },
      async () => {
        code.captureSoon();
        // Until now, nobody knew the roles that it brings.
        await moveOldRoleNames(useCases);
        agents.onExtensionsChanged();
        const clientVersion = client.assets.version();
        if (clientVersion)
          options.events.publish({ type: "client-changed", clientVersion });
      },
    );
    code.captureSoon();
    await moveOldRoleNames(useCases);
    /** The browser asks about an extension that changed. */
    const checkExtensions = async () => {
      if (!(await host.refresh())) return;
      options.events.publish({
        type: "workspace-updated",
        at: new Date().toISOString(),
        reason: "extensions",
      });
    };
    const commandSession = crypto.randomUUID();
    const handleCommand = commandRoute({
      gate,
      workspaceDir: registration.workspace,
      disk,
      useCases,
      session: commandSession,
      codeChanged: () => code.status().changed,
      warnings: host.warnings,
    });
    const handleExport = exportRoute({
      gate,
      approvals: host.approvals,
      workspaceDir: options.workspaceDir,
      machine: options.login,
      useCases,
      session: commandSession,
      codeChanged: () => code.status().changed,
      warnings: host.warnings,
    });
    const handleListen = listenRoute({
      gate,
      useCases,
      session: commandSession,
      codeChanged: () => code.status().changed,
      warnings: host.warnings,
    });
    const agents = createAgentHub({
      ...options,
      disk,
      gate,
      useCases,
      extensions: host,
      code: core.fingerprint,
    });
    cleanup.push(agents.close);
    const presence = new Presence(options.events);
    // Only the agents code gets the sockets that it opened itself.
    const ofAgents = (ws: ServerWebSocket<SocketData>) =>
      ws as ServerWebSocket<AgentsSocketData>;
    const sockets = gateSockets<SocketData>({
      gate,
      maxPayloadLength: MAX_PAYLOAD_BYTES,
      handler: {
        open: (ws, who) => {
          if (isEvents(ws)) {
            openEvents({
              ws,
              who,
              gate,
              presence,
              events: options.events,
              clientVersion: client.assets.version(),
              findInitiative: (name) =>
                useCases.manageInitiatives.findInitiative(name),
            });
          } else agents.sockets.open(ofAgents(ws), who);
        },
        message: (ws, ...rest) => {
          if (!isEvents(ws)) agents.sockets.message(ofAgents(ws), ...rest);
        },
        close: (ws, code, reason) => {
          if (isEvents(ws)) {
            ws.data.unsubscribe?.();
            presence.leave(ws);
          } else agents.sockets.close(ofAgents(ws), code, reason);
        },
      },
    });
    const events = async (): Promise<Place<SocketData>> => ({
      need: SOCKET_NEEDS.events,
      initiative: null,
      data: { kind: "events" },
    });
    /** For what the app does not answer itself. */
    const withKey = async (
      request: Request,
      answer: (request: Request, caller: Caller) => Promise<Response>,
    ): Promise<Response> => answer(request, await gate.enter(keyIn(request)));
    const { publicAddress } = options;
    const listen = (hostname: string, port: number) =>
      Bun.serve<GatedData<SocketData>>({
        hostname,
        port,
        fetch: (request, bunServer) => {
          const rejected = rejectForeignRequest(request, {
            address: publicAddress,
            isLocal: true,
            // A provider can send a form to it, from its own website.
            fromAnywhere: new URL(request.url).pathname === SSO_CALLBACK_PATH,
          });
          if (rejected) return rejected;
          const url = new URL(request.url);
          const { pathname } = url;
          if (request.method === "GET" && pathname === SERVER_PATH) {
            return proofFor(
              gate,
              url.searchParams,
              ownAddresses(bunServer.port ?? 0, publicAddress),
            ).then((proof) =>
              Response.json(
                {
                  workspace: registration.workspace,
                  code: code.status(),
                  commandSession,
                  ...(proof ? { proof } : {}),
                } satisfies ServerStatus,
                { headers: { "Cache-Control": "no-store" } },
              ),
            );
          }
          if (request.method === "POST" && pathname === COMMAND_PATH) {
            // An operation can take longer than a connection may be idle.
            bunServer.timeout(request, 0);
            return withKey(request, handleCommand).finally(code.captureSoon);
          }
          if (request.method === "POST" && pathname === EXPORT_PATH) {
            // Building the code for the browser can take long.
            bunServer.timeout(request, 0);
            return withKey(request, handleExport).finally(code.captureSoon);
          }
          if (request.method === "POST" && pathname === LISTEN_PATH) {
            return withKey(request, handleListen).finally(code.captureSoon);
          }
          const place = pathname === EVENTS_PATH ? events : agents.placeAt(url);
          if (place) return sockets.upgrade(request, bunServer, place);
          const response = app.fetch(
            asSentTo(request, publicAddress),
            bunServer,
          );
          // A route may import a module the first time it runs. Remember it before reporting
          // changes rather than establishing its baseline at the next discovery request.
          if (!pathname.startsWith("/api/")) return response;
          return Promise.resolve(response).finally(
            // Somebody may be working on an extension, so its next edit has to count.
            pathname.includes("/extensions/")
              ? code.captureImports
              : code.captureSoon,
          );
        },
        websocket: sockets.websocket,
        error: (error) => {
          if (error instanceof RefusedError) return refusal(error);
          throw error;
        },
        idleTimeout: 120,
      });
    const { main: server, stop } = bindServer(options.port, (port) =>
      listenOnOwn(port, listen, { also: options.listenAddress }),
    );
    cleanup.push(async () => {
      agents.beginClose();
      await stop();
    });
    const { access } = gate;
    cleanup.push(
      watchKeys(
        access,
        {
          onChange: async () => {
            await sockets.recheck();
            agents.onAccessChanged();
            await useCases.claimTasks.releaseFromEndedKeys();
            options.events.publish({ type: "access-changed" });
          },
          onNewSigningKey: () => options.onNewSigningKey?.(),
          onLost: (error) => void close(error),
        },
        options.timers,
      ),
    );
    const { port = 0 } = server;
    await registration.publish(`http://127.0.0.1:${port}`);
    cleanup.push(
      watchWorkspace(
        disk,
        options.workspaceDir,
        options.events,
        () => {
          client.rebuild();
          checkExtensions().catch((err) =>
            console.error("[atelier] an extension could not be read:", err),
          );
        },
        watchVersions(useCases, agents.stopControllers),
        options.timers,
      ),
    );
    cleanup.push(
      watchDocs(
        disk,
        options.workspaceDir,
        useCases,
        options.events,
        options.timers,
      ),
    );
    cleanup.push(watchExternalAgents(useCases, options.events, options.timers));
    return {
      app,
      server,
      loadedExtensions,
      signInLinks: signInLinks(access, {
        address: ownAddresses(port, publicAddress)[0],
        workspaceDir: registration.workspace,
      }),
      close: () => close(),
      closed,
    };
  }
}

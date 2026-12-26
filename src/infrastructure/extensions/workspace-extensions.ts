import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Hono } from "hono";
import type { AtelierService } from "../../application/atelier-service.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";
import type { PlaybookBundle } from "../../model/index.ts";

const VALID_NAMESPACE_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Storage-agnostic context passed to Playbook and Extension server modules.
 * Core NEVER passes the root Hono `app` or raw `.atelier/` workspace filesystem paths.
 */
export interface PlaybookServerContext {
  /** Isolated Hono sub-router mounted by Core strictly at `/api/ext/<namespace>/`. */
  readonly router: Hono;
  readonly namespace: string;
  readonly basePath: string;
  readonly service: AtelierService;
  readonly events: EventBus;
}

export type WorkspaceServerExtensionContext = PlaybookServerContext;

export interface WorkspaceServerExtension {
  readonly id?: string;
  readonly playbookBundle?: PlaybookBundle;
  registerRoutes?(ctx: PlaybookServerContext): void | Promise<void>;
}

export interface DiscoveredWorkspaceExtension {
  readonly namespace: string;
  readonly dir: string;
  readonly serverModule: string | null;
  readonly clientModule: string | null;
}

export interface DiscoveredWorkspaceExtensions {
  readonly extensionsDir: string;
  readonly entries: readonly DiscoveredWorkspaceExtension[];
  readonly serverModules: readonly string[];
  readonly clientModules: readonly string[];
}

function findEntrypoint(
  dir: string,
  basename: "server" | "client",
): string | null {
  for (const ext of [".tsx", ".ts", ".jsx", ".js"]) {
    const candidate = join(dir, `${basename}${ext}`);
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function validateExtensionNamespace(namespace: string): string {
  if (!VALID_NAMESPACE_RE.test(namespace)) {
    throw new Error(
      `Invalid extension/playbook namespace "${namespace}": must match /^[a-z0-9][a-z0-9-]*$/.`,
    );
  }
  return namespace;
}

/**
 * Mounts a single Playbook or Extension route registrar onto an isolated Hono sub-router
 * strictly under `/api/ext/<namespace>/`, rejecting invalid or duplicate namespaces at boot.
 */
export async function mountNamespacedExtensionRoutes(input: {
  readonly app: Hono;
  readonly namespace: string;
  readonly registeredNamespaces: Set<string>;
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly register: (ctx: PlaybookServerContext) => void | Promise<void>;
}): Promise<string> {
  const namespace = validateExtensionNamespace(input.namespace);
  if (input.registeredNamespaces.has(namespace)) {
    throw new Error(
      `Duplicate extension/playbook route namespace "${namespace}" at /api/ext/${namespace}/. Every Playbook and Extension must use a unique namespace.`,
    );
  }
  input.registeredNamespaces.add(namespace);
  const subRouter = new Hono();
  const basePath = `/api/ext/${namespace}`;
  await input.register({
    router: subRouter,
    namespace,
    basePath,
    service: input.service,
    events: input.events,
  });
  input.app.route(basePath, subRouter);
  return basePath;
}

/**
 * Discovers unified project-local Playbooks and Extensions under `<workspaceDir>/extensions/<namespace>/`.
 */
export function discoverWorkspaceExtensions(
  workspaceDir: string,
): DiscoveredWorkspaceExtensions {
  const extensionsDir = resolve(workspaceDir, "extensions");
  if (!existsSync(extensionsDir) || !statSync(extensionsDir).isDirectory()) {
    return {
      extensionsDir,
      entries: [],
      serverModules: [],
      clientModules: [],
    };
  }

  const entries: DiscoveredWorkspaceExtension[] = [];
  const serverModules: string[] = [];
  const clientModules: string[] = [];

  for (const entry of readdirSync(extensionsDir).sort()) {
    if (entry.startsWith(".")) continue;
    const extDir = join(extensionsDir, entry);
    if (!statSync(extDir).isDirectory()) continue;
    const serverModule = findEntrypoint(extDir, "server");
    const clientModule = findEntrypoint(extDir, "client");
    entries.push({
      namespace: entry,
      dir: extDir,
      serverModule,
      clientModule,
    });
    if (serverModule) serverModules.push(serverModule);
    if (clientModule) clientModules.push(clientModule);
  }

  return { extensionsDir, entries, serverModules, clientModules };
}

/**
 * Mounts all registered PlaybookBundle server routes and discovered workspace extensions
 * strictly onto isolated `/api/ext/<namespace>/` sub-routers.
 */
export async function registerWorkspaceServerExtensions(input: {
  readonly app: Hono;
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly workspaceDir: string;
  readonly registeredNamespaces?: Set<string>;
}): Promise<readonly string[]> {
  const registeredNamespaces = input.registeredNamespaces ?? new Set<string>();
  const mounted: string[] = [];

  // 1. Mount registered PlaybookBundle routes (Embedded Playbook + packaged Playbooks)
  for (const bundle of input.service.playbookRegistry.list()) {
    if (!bundle.registerServerRoutes) continue;
    const basePath = await mountNamespacedExtensionRoutes({
      app: input.app,
      namespace: bundle.manifest.id,
      registeredNamespaces,
      service: input.service,
      events: input.events,
      register: (ctx) => bundle.registerServerRoutes?.(ctx),
    });
    mounted.push(basePath);
  }

  // 2. Mount workspace-local Extensions under `<workspaceDir>/extensions/<namespace>/`
  const discovered = discoverWorkspaceExtensions(input.workspaceDir);
  for (const ext of discovered.entries) {
    if (!ext.serverModule) continue;
    const mod = (await import(
      pathToFileURL(ext.serverModule).href
    )) as Partial<WorkspaceServerExtension> & {
      default?: Partial<WorkspaceServerExtension>;
    };
    const bundle = mod.playbookBundle ?? mod.default?.playbookBundle;
    if (bundle) {
      input.service.registerPlaybookBundle(bundle);
    }
    const register =
      mod.registerRoutes ??
      mod.default?.registerRoutes ??
      (bundle?.registerServerRoutes
        ? (ctx: PlaybookServerContext) => bundle.registerServerRoutes?.(ctx)
        : undefined);
    if (typeof register === "function") {
      const namespace =
        mod.id ?? mod.default?.id ?? bundle?.manifest.id ?? ext.namespace;
      const basePath = await mountNamespacedExtensionRoutes({
        app: input.app,
        namespace,
        registeredNamespaces,
        service: input.service,
        events: input.events,
        register,
      });
      mounted.push(basePath);
    }
  }

  return mounted;
}

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Hono } from "hono";
import type { AtelierService } from "../../application/atelier-service.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";
import type {
  ModelKeySupplier,
  Operation,
  PlaybookBundle,
} from "../../model/index.ts";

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
  /** Operations that work with every Playbook. Others belong in the PlaybookBundle. */
  readonly operations?: readonly Operation[];
  /** Supplies the key with which the built-in agents reach the models. */
  readonly modelKeys?: ModelKeySupplier;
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

export interface LoadedWorkspaceExtension {
  readonly namespace: string;
  /** The path of its server module. Missing if it was not loaded from a file. */
  readonly path?: string;
  readonly module: Partial<WorkspaceServerExtension>;
}

/**
 * Imports the server module of every workspace extension. One that cannot be imported is
 * reported and skipped, so it does not affect the others.
 */
export async function loadWorkspaceExtensions(
  workspaceDir: string,
): Promise<readonly LoadedWorkspaceExtension[]> {
  const loaded: LoadedWorkspaceExtension[] = [];
  for (const ext of discoverWorkspaceExtensions(workspaceDir).entries) {
    if (!ext.serverModule) continue;
    try {
      const mod = (await import(
        pathToFileURL(ext.serverModule).href
      )) as Partial<WorkspaceServerExtension> & {
        default?: Partial<WorkspaceServerExtension>;
      };
      loaded.push({
        namespace: ext.namespace,
        path: ext.serverModule,
        module: { ...mod.default, ...mod },
      });
    } catch (err) {
      reportExtensionFailure(ext.namespace, err);
    }
  }
  return loaded;
}

/**
 * Makes the Playbooks and operations of extensions known to the service. Call this before the workspace is
 * opened, because an initiative can use one of them.
 */
export function registerExtensionPlaybooks(
  service: Pick<
    AtelierService,
    "registerPlaybookBundle" | "registerOperations"
  >,
  extensions: readonly LoadedWorkspaceExtension[],
): void {
  for (const { namespace, module } of extensions) {
    try {
      if (module.operations) {
        service.registerOperations(namespace, module.operations);
      }
      if (module.playbookBundle) {
        service.registerPlaybookBundle(module.playbookBundle);
      }
    } catch (err) {
      reportExtensionFailure(namespace, err);
    }
  }
}

function reportExtensionFailure(namespace: string, err: unknown): void {
  const reason = err instanceof Error ? err.message : String(err);
  console.error(`[atelier] extension "${namespace}" was not loaded: ${reason}`);
}

/**
 * Mounts all registered PlaybookBundle server routes and discovered workspace extensions
 * strictly onto isolated `/api/ext/<namespace>/` sub-routers.
 */
export async function registerWorkspaceServerExtensions(input: {
  readonly app: Hono;
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly extensions: readonly LoadedWorkspaceExtension[];
  readonly registeredNamespaces?: Set<string>;
}): Promise<readonly string[]> {
  const registeredNamespaces = input.registeredNamespaces ?? new Set<string>();
  const mounted: string[] = [];
  const extensionBundles = new Set(
    input.extensions.map((ext) => ext.module.playbookBundle),
  );

  // 1. Mount registered PlaybookBundle routes (Embedded Playbook + packaged Playbooks)
  for (const bundle of input.service.playbookRegistry.list()) {
    if (!bundle.registerServerRoutes || extensionBundles.has(bundle)) continue;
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
  for (const { namespace: directory, module } of input.extensions) {
    const bundle = module.playbookBundle;
    const register =
      module.registerRoutes ??
      (bundle?.registerServerRoutes
        ? (ctx: PlaybookServerContext) => bundle.registerServerRoutes?.(ctx)
        : undefined);
    if (typeof register !== "function") continue;
    mounted.push(
      await mountNamespacedExtensionRoutes({
        app: input.app,
        namespace: module.id ?? bundle?.manifest.id ?? directory,
        registeredNamespaces,
        service: input.service,
        events: input.events,
        register,
      }),
    );
  }

  return mounted;
}

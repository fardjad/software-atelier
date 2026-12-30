import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Hono } from "hono";
import YAML from "yaml";
import {
  contributorIdProblem,
  type LoadPlaybooks,
} from "../../../application/extending/index.ts";
import type { Atelier } from "../../../application/index.ts";
import type {
  ModelKeySupplier,
  Operation,
  Playbook,
  PlaybookBundle,
} from "../../../model/index.ts";
import type { EventBus } from "../events/event-bus.ts";

/**
 * Storage-agnostic context passed to Playbook and Extension server modules.
 * Core NEVER passes the root Hono `app` or raw `.atelier/` workspace filesystem paths.
 */
export interface PlaybookServerContext {
  /**
   * An isolated Hono router. Core mounts it below the initiative, at `playbooks/<id>/` for a
   * Playbook, and at `extensions/<id>/` for an extension that has none of its own.
   */
  readonly router: Hono;
  readonly id: string;
  /** Such as `/api/initiatives/:initiative/playbooks/<id>`. */
  readonly basePath: string;
  readonly atelier: Atelier;
  readonly events: EventBus;
}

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
  /** The name of its folder. */
  readonly folder: string;
  readonly dir: string;
  readonly serverModule: string | null;
  readonly clientModule: string | null;
}

export interface DiscoveredWorkspaceExtensions {
  readonly extensionsDir: string;
  readonly entries: readonly DiscoveredWorkspaceExtension[];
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

/**
 * Discovers unified project-local Playbooks and Extensions under `<workspaceDir>/extensions/<folder>/`.
 */
export function discoverWorkspaceExtensions(
  workspaceDir: string,
): DiscoveredWorkspaceExtensions {
  const extensionsDir = resolve(workspaceDir, "extensions");
  if (!existsSync(extensionsDir) || !statSync(extensionsDir).isDirectory()) {
    return {
      extensionsDir,
      entries: [],
      clientModules: [],
    };
  }

  const entries: DiscoveredWorkspaceExtension[] = [];
  const clientModules: string[] = [];

  for (const entry of readdirSync(extensionsDir).sort()) {
    if (entry.startsWith(".")) continue;
    const extDir = join(extensionsDir, entry);
    if (!statSync(extDir).isDirectory()) continue;
    const serverModule = findEntrypoint(extDir, "server");
    const clientModule = findEntrypoint(extDir, "client");
    entries.push({
      folder: entry,
      dir: extDir,
      serverModule,
      clientModule,
    });
    if (clientModule) clientModules.push(clientModule);
  }

  return { extensionsDir, entries, clientModules };
}

export interface LoadedWorkspaceExtension {
  /** For its command, its routes, and results: the id in its code, or the name of its folder. */
  readonly id: string;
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
  report = reportExtensionFailure,
): Promise<readonly LoadedWorkspaceExtension[]> {
  const loaded = new Map<string, LoadedWorkspaceExtension>();
  for (const ext of discoverWorkspaceExtensions(workspaceDir).entries) {
    if (!ext.serverModule) continue;
    try {
      const module = await importServerModule(ext.serverModule);
      const id = extensionId(ext, module);
      if (loaded.has(id)) {
        throw new Error(`Another extension already has the id "${id}".`);
      }
      loaded.set(id, { id, path: ext.serverModule, module });
    } catch (err) {
      report(ext.folder, err);
    }
  }
  return [...loaded.values()];
}

async function importServerModule(
  path: string,
): Promise<Partial<WorkspaceServerExtension>> {
  const mod = (await import(
    pathToFileURL(path).href
  )) as Partial<WorkspaceServerExtension> & {
    default?: Partial<WorkspaceServerExtension>;
  };
  return { ...mod.default, ...mod };
}

type PlaybookIds = Partial<Pick<Playbook, "id" | "extendsPlaybookId">>;

/** What `playbook.yaml` says, or null if there is none. */
function playbookInFile({
  dir,
  folder,
}: DiscoveredWorkspaceExtension): PlaybookIds | null {
  const path = join(dir, "playbook.yaml");
  if (!existsSync(path)) return null;
  const { id = folder, extendsPlaybookId } = (YAML.parse(
    readFileSync(path, "utf8"),
  ) ?? {}) as PlaybookIds;
  return { id, ...(extendsPlaybookId ? { extendsPlaybookId } : {}) };
}

export interface ClientExtension {
  /** The same as for its command and its routes. */
  readonly id: string;
  /** The Playbook that it is, or that it adds something to. */
  readonly playbookId?: string;
  /** The path of its client module. */
  readonly path: string;
}

/**
 * The extensions that show something in the browser. One whose server module cannot be loaded is
 * left out, because its id is not known then. The server says what is wrong with it.
 */
export async function listClientExtensions(
  workspaceDir: string,
): Promise<readonly ClientExtension[]> {
  const found: ClientExtension[] = [];
  for (const ext of discoverWorkspaceExtensions(workspaceDir).entries) {
    if (!ext.clientModule) continue;
    try {
      const module = ext.serverModule
        ? await importServerModule(ext.serverModule)
        : {};
      const id = extensionId(ext, module);
      if (found.some((e) => e.id === id)) continue;
      const playbook = module.playbookBundle?.manifest ?? playbookInFile(ext);
      const playbookId = playbook?.extendsPlaybookId ?? playbook?.id;
      found.push({
        id,
        ...(playbookId ? { playbookId } : {}),
        path: ext.clientModule,
      });
    } catch {}
  }
  return found;
}

/** The code that hands each client module to the browser, with the id of its extension. */
export const clientRegistrations = (
  extensions: readonly ClientExtension[],
  specifierOf: (path: string) => string,
): string =>
  extensions
    .map(
      ({ path, ...from }, i) =>
        `import * as ext${i} from ${JSON.stringify(specifierOf(path))};\nregisterPlaybookClient(${JSON.stringify(from)}, ext${i}.default ?? ext${i});`,
    )
    .join("\n");

function extensionId(
  ext: DiscoveredWorkspaceExtension,
  { id: own, playbookBundle }: Partial<WorkspaceServerExtension>,
): string {
  const ofPlaybook = playbookBundle?.manifest.id ?? playbookInFile(ext)?.id;
  if (own && ofPlaybook && own !== ofPlaybook) {
    throw new Error(
      `It has two ids, "${own}" and "${ofPlaybook}" in its Playbook. Give both the same one, or remove \`id\`.`,
    );
  }
  const id = ofPlaybook ?? own ?? ext.folder;
  const problem = contributorIdProblem(id);
  if (problem) throw new Error(problem);
  return id;
}

/**
 * Registers extensions before opening the workspace, because an initiative can use one of them.
 */
export function registerExtensionPlaybooks(
  playbooks: Pick<
    LoadPlaybooks,
    "registerPlaybookBundle" | "registerOperations"
  >,
  extensions: readonly LoadedWorkspaceExtension[],
  report = reportExtensionFailure,
): void {
  for (const { id, module } of extensions) {
    try {
      // Without either of them, it still gets a command and routes.
      if (module.operations || !module.playbookBundle) {
        playbooks.registerOperations(id, module.operations ?? []);
      }
      if (module.playbookBundle) {
        playbooks.registerPlaybookBundle(module.playbookBundle);
      }
    } catch (err) {
      report(id, err);
    }
  }
}

export function extensionFailureText(name: string, err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err);
  return `[atelier] extension "${name}" was not loaded: ${reason}`;
}

export function reportExtensionFailure(name: string, err: unknown): void {
  console.error(extensionFailureText(name, err));
}

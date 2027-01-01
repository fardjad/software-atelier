import { join } from "node:path";
import type { Hono, MiddlewareHandler } from "hono";
import YAML from "yaml";
import {
  contributorIdProblem,
  type LoadPlaybooks,
} from "../../../application/extending/index.ts";
import type { Atelier } from "../../../application/index.ts";
import type {
  AccessBundle,
  AuthBundle,
  ModelKeySupplier,
  Need,
  Operation,
  Playbook,
  PlaybookBundle,
} from "../../../model/index.ts";
import {
  type ExtensionApprovals,
  extensionApprovals,
} from "../../shared/extension-approvals.ts";
import type { EventBus } from "../events/event-bus.ts";
import type { Disk } from "../persistence/disk.ts";
import {
  type DiscoveredWorkspaceExtension,
  discoverWorkspaceExtensions,
} from "./discover.ts";
import type { ExtensionCode } from "./extension-code.ts";
import { importAllowed } from "./run-allowed-code.ts";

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
  /**
   * Says what somebody needs for a route, as in `router.post(path, needs("write"), handler)`: a
   * permission of Core, a short name from your `access`, `admin`, or `person` for the browser of a
   * person. Without it, a route to read needs `read`, and any other one `send-work`.
   */
  readonly needs: (
    need: Need,
    options?: {
      /**
       * The collections that the route writes as part of its own work, and `phases` for the
       * enabled phases. Then it can save them also for somebody without `write`.
       */
      readonly saves?: readonly string[];
    },
  ) => MiddlewareHandler;
  readonly id: string;
  /** Such as `/api/initiatives/:initiative/playbooks/<id>`. */
  readonly basePath: string;
  readonly atelier: Atelier;
  readonly events: EventBus;
  /**
   * The text of a file of the project, by its path there. Null for one that is not there, that is
   * hidden, or that can have secrets.
   */
  readonly readProjectFile: (path: string) => Promise<string | null>;
}

export interface WorkspaceServerExtension extends AccessBundle, AuthBundle {
  readonly id?: string;
  readonly playbookBundle?: PlaybookBundle;
  /** Operations that work with every Playbook. Others belong in the PlaybookBundle. */
  readonly operations?: readonly Operation[];
  /** Supplies the key with which the built-in agents reach the models. */
  readonly modelKeys?: ModelKeySupplier;
  registerRoutes?(ctx: PlaybookServerContext): void | Promise<void>;
}

export interface LoadedWorkspaceExtension {
  /** For its command, its routes, and results: the id in its code, or the name of its folder. */
  readonly id: string;
  /** The path of its server module. Missing if it was not loaded from a file. */
  readonly path?: string;
  readonly module: Partial<WorkspaceServerExtension>;
}

/**
 * Imports the server module of every workspace extension that somebody allowed in the browser. One
 * that cannot be imported is reported and skipped, so it does not affect the others.
 */
export async function loadWorkspaceExtensions(
  workspaceDir: string,
  report = reportExtensionFailure,
): Promise<readonly LoadedWorkspaceExtension[]> {
  return loadAllowedExtensions(
    workspaceDir,
    extensionApprovals(workspaceDir),
    report,
  );
}

/** Only a test and a trial program ask others than the account of the user. */
export async function loadAllowedExtensions(
  workspaceDir: string,
  approvals: ExtensionApprovals,
  report = reportExtensionFailure,
): Promise<readonly LoadedWorkspaceExtension[]> {
  const loaded: LoadedWorkspaceExtension[] = [];
  const { entries } = discoverWorkspaceExtensions(workspaceDir, approvals.disk);
  for (const ext of entries) {
    try {
      const next = await loadExtension(ext, approvals, loaded);
      if (next) loaded.push(next);
    } catch (err) {
      report(ext.folder, err);
    }
  }
  return loaded;
}

/** Null if the extension has no server module. */
export async function loadExtension(
  ext: DiscoveredWorkspaceExtension,
  approvals: ExtensionApprovals,
  others: readonly LoadedWorkspaceExtension[],
): Promise<LoadedWorkspaceExtension | null> {
  if (!ext.serverModule) return null;
  const { disk } = approvals;
  const module = await importServerModule(await approvals.require(ext), disk);
  const id = extensionId(ext, module, disk);
  if (others.some((other) => other.id === id)) {
    throw new Error(`Another extension already has the id "${id}".`);
  }
  return { id, path: ext.serverModule, module };
}

/** `code` has to be what somebody allowed. */
async function importServerModule(
  code: ExtensionCode,
  disk: Disk,
): Promise<Partial<WorkspaceServerExtension>> {
  if (!code.serverEntry) return {};
  const mod = (await importAllowed(
    code.serverEntry,
    code,
    disk,
  )) as Partial<WorkspaceServerExtension> & {
    default?: Partial<WorkspaceServerExtension>;
  };
  return { ...mod.default, ...mod };
}

type PlaybookIds = Partial<Pick<Playbook, "id" | "extendsPlaybookId">>;

/** What `playbook.yaml` says, or null if there is none. */
function playbookInFile(
  { dir, folder }: DiscoveredWorkspaceExtension,
  disk: Disk,
): PlaybookIds | null {
  const path = join(dir, "playbook.yaml");
  if (!disk.isFile(path)) return null;
  const { id = folder, extendsPlaybookId } = (YAML.parse(disk.readNow(path)) ??
    {}) as PlaybookIds;
  return { id, ...(extendsPlaybookId ? { extendsPlaybookId } : {}) };
}

export interface ClientExtension {
  /** The same as for its command and its routes. */
  readonly id: string;
  /** The Playbook that it is, or that it adds something to. */
  readonly playbookId?: string;
  readonly extension: DiscoveredWorkspaceExtension;
  /** What somebody allowed. A bundle has nothing else of the extension. */
  readonly code: ExtensionCode;
}

/**
 * The allowed extensions that show something in the browser. One whose server module cannot be
 * loaded is left out, because its id is not known then. The server says what is wrong with it.
 */
export async function listClientExtensions(
  workspaceDir: string,
  approvals = extensionApprovals(workspaceDir),
): Promise<readonly ClientExtension[]> {
  const found: ClientExtension[] = [];
  const { disk } = approvals;
  for (const ext of discoverWorkspaceExtensions(workspaceDir, disk).entries) {
    if (!ext.clientModule) continue;
    try {
      const code = await approvals.require(ext);
      const module = await importServerModule(code, disk);
      const id = extensionId(ext, module, disk);
      if (found.some((e) => e.id === id)) continue;
      const playbook =
        module.playbookBundle?.manifest ?? playbookInFile(ext, disk);
      const playbookId = playbook?.extendsPlaybookId ?? playbook?.id;
      found.push({
        id,
        ...(playbookId ? { playbookId } : {}),
        extension: ext,
        code,
      });
    } catch {}
  }
  return found;
}

function extensionId(
  ext: DiscoveredWorkspaceExtension,
  { id: own, playbookBundle }: Partial<WorkspaceServerExtension>,
  disk: Disk,
): string {
  const ofPlaybook =
    playbookBundle?.manifest.id ?? playbookInFile(ext, disk)?.id;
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
    "registerPlaybookBundle" | "registerOperations" | "registerAccess"
  >,
  extensions: readonly LoadedWorkspaceExtension[],
  report = reportExtensionFailure,
): void {
  for (const { id, module } of extensions) {
    try {
      // Its operations can name its permissions.
      if (module.access) playbooks.registerAccess(id, module.access);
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

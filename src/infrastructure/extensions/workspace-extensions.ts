import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Hono } from "hono";
import type { AtelierService } from "../../application/atelier-service.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";

export interface WorkspaceServerExtensionContext {
  readonly app: Hono;
  readonly service: AtelierService;
  readonly events: EventBus;
  readonly workspaceDir: string;
}

export interface WorkspaceServerExtension {
  readonly id?: string;
  registerRoutes(ctx: WorkspaceServerExtensionContext): void | Promise<void>;
}

export interface DiscoveredWorkspaceExtensions {
  readonly extensionsDir: string;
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

/**
 * Discovers project-local extensions under `<workspaceDir>/extensions/<extension-name>/`.
 *
 * Each extension directory may provide:
 * - `server.ts` exporting `registerRoutes(ctx)` (or default export with `registerRoutes`)
 * - `client.tsx` / `client.ts` exporting `blocks` (record of block ID -> React renderer)
 */
export function discoverWorkspaceExtensions(
  workspaceDir: string,
): DiscoveredWorkspaceExtensions {
  const extensionsDir = resolve(workspaceDir, "extensions");
  if (!existsSync(extensionsDir) || !statSync(extensionsDir).isDirectory()) {
    return { extensionsDir, serverModules: [], clientModules: [] };
  }

  const serverModules: string[] = [];
  const clientModules: string[] = [];

  for (const entry of readdirSync(extensionsDir).sort()) {
    if (entry.startsWith(".")) continue;
    const extDir = join(extensionsDir, entry);
    if (!statSync(extDir).isDirectory()) continue;
    const serverEntry = findEntrypoint(extDir, "server");
    if (serverEntry) serverModules.push(serverEntry);
    const clientEntry = findEntrypoint(extDir, "client");
    if (clientEntry) clientModules.push(clientEntry);
  }

  return { extensionsDir, serverModules, clientModules };
}

/**
 * Dynamically mounts all discovered workspace server extensions onto the Hono app.
 * Core Atelier stays completely unaware of project-specific routes or domain schemas.
 */
export async function registerWorkspaceServerExtensions(
  ctx: WorkspaceServerExtensionContext,
): Promise<readonly string[]> {
  const discovered = discoverWorkspaceExtensions(ctx.workspaceDir);
  const loaded: string[] = [];

  for (const modPath of discovered.serverModules) {
    const mod = (await import(
      pathToFileURL(modPath).href
    )) as Partial<WorkspaceServerExtension> & {
      default?: Partial<WorkspaceServerExtension>;
    };
    const register = mod.registerRoutes ?? mod.default?.registerRoutes;
    if (typeof register === "function") {
      await register(ctx);
      loaded.push(mod.id ?? mod.default?.id ?? modPath);
    }
  }

  return loaded;
}

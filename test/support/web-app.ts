/** A web app for a temporary workspace, which the commands of a test go through. */
import { realpath } from "node:fs/promises";
import { GitChangeTracker } from "../../src/infrastructure/adapters/changes/git-change-tracker.ts";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { MermaidDiagramValidator } from "../../src/infrastructure/adapters/validation/mermaid-diagram-validator.ts";
import { createUseCases } from "../../src/infrastructure/shared/atelier.ts";
import { startAtelierServer } from "../../src/infrastructure/web-server/server.ts";
import type { PlaybookBundle } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";

type WebApp = Awaited<ReturnType<typeof startAtelierServer>>;

const running = new Map<string, Promise<WebApp>>();

/**
 * Starts the web app of a workspace in this process, on a free port, as `atelier serve` sets it
 * up. A workspace that has one already keeps it. The test must not run a command with
 * `spawnSync`, which would stop the web app from answering.
 */
export async function webAppFor(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[] = EMBEDDED_PLAYBOOK_BUNDLES,
): Promise<WebApp> {
  const key = await realpath(workspaceDir).catch(() => workspaceDir);
  let web = running.get(key);
  if (!web) {
    web = start(workspaceDir, playbooks);
    running.set(key, web);
  }
  return web;
}

async function start(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[],
): Promise<WebApp> {
  const repo = new FilesystemRepository(workspaceDir, playbooks);
  const events = new InMemoryEventBus();
  const useCases = createUseCases(repo, events, {
    diagramValidator: new MermaidDiagramValidator(),
    playbooks,
    origin: "browser",
    changes: new GitChangeTracker(workspaceDir, repo),
  });
  return startAtelierServer({
    useCases,
    events,
    workspaceDir,
    port: 0,
    selfDev: false,
    // Commands need no browser app, so it is not built.
    assetsDir: workspaceDir,
  });
}

/** Stops every web app that `webAppFor` started. Call it before the workspaces are removed. */
export async function closeWebApps(): Promise<void> {
  const all = [...running.values()];
  running.clear();
  for (const web of all) await (await web).close();
}

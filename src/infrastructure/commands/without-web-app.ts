/**
 * What a command does if it finds no web app. It only reads the versions of the workspace, to
 * say the same about them as the web app would, and changes nothing.
 */
import { PlaybookRegistry } from "../../application/extending/index.ts";
import { assertCurrentVersions } from "../../application/workspace/index.ts";
import type { PlaybookBundle } from "../../model/index.ts";
import {
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "../adapters/extensions/workspace-extensions.ts";
import { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import { shellQuote } from "../shared/shell-quote.ts";

/** Throws the upgrade prompt or the read error. `isNew` if there is no workspace yet. */
export async function checkWithoutWebApp(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[],
): Promise<{ readonly isNew: boolean }> {
  // An extension can have a Playbook whose data has a version of its own.
  const registry = new PlaybookRegistry(playbooks);
  registerExtensionPlaybooks(
    {
      registerPlaybookBundle: (bundle) => registry.register(bundle),
      registerOperations: (owner, operations) =>
        registry.registerOperations(owner, operations),
    },
    await loadWorkspaceExtensions(workspaceDir),
  );
  const { stored, playbooks: declared } = await new FilesystemRepository(
    workspaceDir,
    registry.list(),
  ).readVersionState();
  assertCurrentVersions(stored, declared);
  return { isNew: stored.isNew && stored.local.isNew };
}

export function noWebApp(workspaceDir: string): Error {
  return new Error(
    [
      `Cannot connect to the web app for ${workspaceDir}. Nothing was changed.`,
      `Start it with: atelier serve --workspace ${shellQuote(workspaceDir)}`,
      "If a web app from an earlier version of Atelier serves this workspace on port 4173, restart it. Never start a second web app for a workspace that has one.",
      "If it runs already, a sandbox may block the connection. Add a rule that lets `atelier` through the sandbox, and run each command on its own.",
    ].join("\n"),
  );
}

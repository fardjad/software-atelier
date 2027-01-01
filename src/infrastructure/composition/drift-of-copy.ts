/**
 * `atelier drift --without-web-app`: lists the drift of a workspace that no web app serves, such as
 * the copy that somebody makes before an upgrade. It only reads files.
 */
import type { UseCases } from "../shared/atelier.ts";
import type { CommandArguments } from "../shared/command-arguments.ts";
import {
  allowedOnMachine,
  extensionApprovals,
} from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";

export async function driftOfCopy(options: {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
  readonly command: CommandArguments;
  readonly machine?: Machine | undefined;
}): Promise<void> {
  const { useCases, workspaceDir, command, machine } = options;
  const { ExtensionHost } = await import("../web-server/extension-host.ts");
  const { runCommand } = await import("../web-server/run-command.ts");
  const { values } = command;
  // The Playbook of an extension decides what depends on what. A copy has an id of its own, so
  // what counts is whether somebody allowed the same code for any workspace here.
  const extensions = new ExtensionHost({
    workspaceDir,
    useCases,
    approvals: allowedOnMachine(
      extensionApprovals(workspaceDir, machine?.configFolder),
    ),
  });
  await extensions.load();
  await useCases.checkVersions.checkVersions();
  for (const warning of extensions.warnings()) console.error(warning);
  const run = () =>
    runCommand("drift", {
      ...command,
      command: "drift",
      useCases,
      workspaceDir,
      output: {
        log: console.log,
        error: console.error,
        fail: () => {
          process.exitCode = 1;
        },
      },
    });
  await (values.initiative === undefined
    ? run()
    : useCases.contentChanges.inInitiative(values.initiative, run));
}

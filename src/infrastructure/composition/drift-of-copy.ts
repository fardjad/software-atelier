/**
 * `atelier drift --without-web-app`: lists the drift of a workspace that no web app serves, such as
 * the copy that somebody makes before an upgrade. It only reads files.
 */
import { DISK } from "../adapters/persistence/disk.ts";
import type { UseCases } from "../shared/atelier.ts";
import type { CommandArguments } from "../shared/command-arguments.ts";
import {
  allowedOnMachine,
  extensionApprovals,
} from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import type { Program } from "../shared/program.ts";

export async function driftOfCopy(options: {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
  readonly command: CommandArguments;
  readonly machine?: Machine | undefined;
  readonly program: Program;
}): Promise<void> {
  const { useCases, workspaceDir, command, machine, program } = options;
  const printError = (text: string) => program.err(`${text}\n`);
  const { ExtensionHost } = await import("../web-server/extension-host.ts");
  const { runCommand } = await import("../web-server/run-command.ts");
  const { values } = command;
  // The Playbook of an extension decides what depends on what. A copy has an id of its own, so
  // what counts is whether somebody allowed the same code for any workspace here.
  const extensions = new ExtensionHost({
    workspaceDir,
    useCases,
    approvals: allowedOnMachine(extensionApprovals(workspaceDir, machine)),
  });
  await extensions.load();
  await useCases.checkVersions.checkVersions();
  for (const warning of extensions.warnings()) printError(warning);
  const run = () =>
    runCommand("drift", {
      ...command,
      command: "drift",
      useCases,
      workspaceDir,
      disk: machine?.disk ?? DISK,
      output: {
        log: (text) => program.out(`${text}\n`),
        error: printError,
        fail: program.fail,
      },
    });
  await (values.initiative === undefined
    ? run()
    : useCases.contentChanges.inInitiative(values.initiative, run));
}

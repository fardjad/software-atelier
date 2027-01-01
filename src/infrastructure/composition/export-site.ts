/**
 * `atelier serve --export`: writes the website of an initiative and stops, for CI, where nobody
 * can sign in. It only reads the workspace, so it also works next to a web app that runs.
 */
import { DISK } from "../adapters/persistence/disk.ts";
import type { UseCases } from "../shared/atelier.ts";
import {
  type ExtensionApprovals,
  extensionApprovals,
  forThisRun,
} from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import type { Values } from "../shared/options.ts";
import type { Program } from "../shared/program.ts";

export async function exportSite(options: {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
  readonly outDir: string;
  readonly values: Values;
  readonly machine?: Machine | undefined;
  readonly program: Program;
}): Promise<void> {
  const { useCases, workspaceDir, outDir, values, machine, program } = options;
  const { ExtensionHost } = await import("../web-server/extension-host.ts");
  const { buildStaticSite } = await import("../web-server/static-export.ts");
  const { writeSite } = await import("../commands/export.ts");
  const saved = extensionApprovals(workspaceDir, machine);
  const approvals: ExtensionApprovals = values["allow-extensions"]
    ? forThisRun(saved)
    : saved;
  const extensions = new ExtensionHost({ workspaceDir, useCases, approvals });
  await extensions.refresh();
  const waiting = extensions.waiting.map(({ name }) => `"${name}"`);
  if (waiting.length > 0) {
    throw new Error(
      `Nothing was exported. Nobody allowed the code of these extensions on this machine: ${waiting.join(", ")}. Allow them in the browser, or add --allow-extensions to run them for this export only.`,
    );
  }
  await extensions.load();
  await useCases.checkVersions.checkVersions();
  const build = () =>
    buildStaticSite({ useCases, workspaceDir, machine, approvals });
  const files = await (values.initiative === undefined
    ? build()
    : useCases.contentChanges.inInitiative(values.initiative, build));
  await writeSite(files, outDir, values.format, program, machine?.disk ?? DISK);
}

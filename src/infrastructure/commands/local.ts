import { handOff } from "../adapters/handoff/cutover.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import type { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import type { UseCases } from "../shared/atelier.ts";
import { createdText, initWorkspace } from "../shared/create-initiative.ts";
import type { Values } from "../shared/options.ts";
import type { Program } from "../shared/program.ts";

export async function runLocalCommand(
  /** `init` before there is a workspace, or `recovery activate`. */
  name: string,
  {
    useCases,
    repo,
    workspaceDir,
    disk,
    values,
    program,
  }: {
    readonly useCases: UseCases;
    readonly repo: FilesystemRepository;
    readonly workspaceDir: string;
    readonly disk: Disk;
    readonly values: Values;
    readonly program: Program;
  },
): Promise<void> {
  const json = values.format === "json";
  switch (name) {
    case "init": {
      const { playbook } = values;
      if (!(await useCases.loadPlaybooks.has(playbook))) {
        throw new Error(
          `Atelier does not come with a Playbook "${playbook}". Nothing was created. If it belongs to an extension, start the web app with \`atelier serve\` and create the initiative there, because commands do not run the code of extensions.`,
        );
      }
      const initiative = await initWorkspace(useCases, values);
      program.out(
        `${json ? JSON.stringify(initiative, null, 2) : createdText(initiative)}\n`,
      );
      break;
    }
    case "recovery activate": {
      const minutes = values.wait === undefined ? 60 : Number(values.wait);
      if (!Number.isFinite(minutes) || minutes < 0)
        throw new Error("--wait must be a number of minutes.");
      const message = await handOff({
        workspaceDir,
        disk,
        listSignals: () => repo.listSignals(),
        stop: Boolean(values.stop),
        force: Boolean(values.force),
        waitMs: minutes * 60_000,
        log: (text) => program.err(`${text}\n`),
      });
      program.out(
        `${json ? JSON.stringify({ ok: true, message }) : message}\n`,
      );
      break;
    }
  }
}

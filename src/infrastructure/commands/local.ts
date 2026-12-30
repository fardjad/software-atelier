import { handOff } from "../adapters/handoff/cutover.ts";
import type { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import type { UseCases } from "../shared/atelier.ts";
import { createdText, initWorkspace } from "../shared/create-initiative.ts";
import type { Values } from "../shared/options.ts";

export async function runLocalCommand(
  /** `init` before there is a workspace, or `recovery activate`. */
  name: string,
  {
    useCases,
    repo,
    workspaceDir,
    values,
  }: {
    readonly useCases: UseCases;
    readonly repo: FilesystemRepository;
    readonly workspaceDir: string;
    readonly values: Values;
  },
): Promise<void> {
  const json = values.format === "json";
  switch (name) {
    case "init": {
      const initiative = await initWorkspace(useCases, values);
      console.log(
        json ? JSON.stringify(initiative, null, 2) : createdText(initiative),
      );
      break;
    }
    case "recovery activate": {
      const minutes = values.wait === undefined ? 60 : Number(values.wait);
      if (!Number.isFinite(minutes) || minutes < 0)
        throw new Error("--wait must be a number of minutes.");
      const message = await handOff({
        workspaceDir,
        listSignals: () => repo.listSignals(),
        stop: Boolean(values.stop),
        force: Boolean(values.force),
        waitMs: minutes * 60_000,
        log: console.error,
      });
      console.log(json ? JSON.stringify({ ok: true, message }) : message);
      break;
    }
  }
}

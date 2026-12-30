/** `init` and `initiative create`, which the web app runs, and `init` also without one. */
import {
  InitiativeIdError,
  WorkspaceNotEmptyError,
} from "../../application/workspace/index.ts";
import { type Initiative, oneLine } from "../../model/index.ts";
import type { UseCases } from "./atelier.ts";
import type { Values } from "./options.ts";

export const createdText = (initiative: Initiative): string =>
  `Created the initiative ${initiative.id} (${oneLine(initiative.title)}) with the Playbook ${initiative.playbookId}.`;

export function createInitiativeFrom(
  useCases: UseCases,
  values: Values,
  title: string,
  onlyFirst = false,
): Promise<Initiative> {
  return useCases.manageInitiatives
    .createInitiative({
      title,
      onlyFirst,
      ...(values.id ? { id: values.id } : {}),
      ...(values.goal ? { goal: values.goal } : {}),
      ...(values.playbook ? { playbookId: values.playbook } : {}),
    })
    .catch((err: unknown) => {
      if (!(err instanceof InitiativeIdError)) throw err;
      throw new Error(`${err.message} Set it with --id.`);
    });
}

/** Creates the first initiative of a workspace, and never a second one. */
export async function initWorkspace(
  useCases: UseCases,
  values: Values,
): Promise<Initiative> {
  const { title } = values;
  if (!title) {
    throw new Error(
      'Usage: atelier init --title "<title>" [--id <id>] [--goal <goal>] [--playbook <id>]',
    );
  }
  return createInitiativeFrom(useCases, values, title, true).catch(
    (err: unknown) => {
      if (!(err instanceof WorkspaceNotEmptyError)) throw err;
      const { id, title: existing } = err.first;
      throw new Error(
        `This workspace has an initiative already: "${id}" (${existing}). Nothing was changed. To create another one, use atelier initiative create --title "<title>".`,
      );
    },
  );
}

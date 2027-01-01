/** What `composition/`, the commands, and the listener share about the command line. */
import { resolve } from "node:path";
import {
  commandNameOf,
  type ExternalAgent,
  type SignalTarget,
} from "../../model/index.ts";
import type { Program } from "./program.ts";
import { shellQuote } from "./shell-quote.ts";

export function resolveWorkspaceDir(
  flag: string | undefined,
  { env, folder }: Program,
): string {
  return resolve(folder, flag ?? env.ATELIER_WORKSPACE ?? ".atelier");
}

export function listenAgainCommand(
  workspaceFlag: string | undefined,
  target?: SignalTarget,
  agent?: Omit<ExternalAgent, "listeningUntil">,
  initiativeId: string | undefined = agent?.initiativeId,
): string {
  const wsArg = workspaceFlag ?? process.env.ATELIER_WORKSPACE ?? ".atelier";
  const only = target ?? agent?.target;
  const targetPart = only ? ` --target ${only}` : "";
  const agentPart = agent
    ? [
        ` --agent ${commandNameOf(agent.id)}`,
        ...(agent.name === commandNameOf(agent.id)
          ? []
          : [` --name ${shellQuote(agent.name)}`]),
        ...(agent.roles ?? []).map((r) => ` --role ${r}`),
        ...(agent.shared ? [" --shared"] : []),
      ].join("")
    : " --agent <your-name>";
  return `atelier listen${agentPart} --initiative ${initiativeId ?? "<id>"} --workspace ${shellQuote(wsArg)}${targetPart} --once`;
}

export function parseClaimForMs(
  minutes: string | undefined,
): number | undefined {
  if (minutes === undefined) return undefined;
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("--claim-for must be a positive number of minutes.");
  }
  return value * 60_000;
}

export const unknownCommand = (words: readonly string[]) =>
  new Error(
    `There is no command "${["atelier", ...words].join(" ")}". \`atelier --help\` lists all commands, and \`atelier --skill\` has the instructions for agents.`,
  );

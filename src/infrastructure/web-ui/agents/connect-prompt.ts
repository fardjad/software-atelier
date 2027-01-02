/** What the user gives to an agent of their own, so that it works for one initiative. */
import { externalAgentIdFrom } from "../../../model/agents/index.ts";
import {
  type CommandSystem,
  shellNote,
  shellQuote,
} from "../../shared/shell-quote.ts";

export function connectPrompt(input: {
  /** What the user calls the agent. */
  readonly name: string;
  /** Without any, the agent takes all roles. */
  readonly roles: readonly {
    readonly id: string;
    readonly work: string;
  }[];
  readonly initiative: { readonly id: string; readonly title: string };
  /** Its folder on the machine of the server. Missing for an agent on another machine. */
  readonly workspaceDir?: string;
  /** Of the machine where the agent runs, and not of this browser. */
  readonly system: CommandSystem;
  /** Where the agent and the user open Atelier. */
  readonly url: string;
  /** Whether other people can send it work. */
  readonly shared: boolean;
}): string {
  const { roles, initiative } = input;
  const name = input.name.trim();
  const id = externalAgentIdFrom(name);
  const { workspaceDir, url, system } = input;
  // Elsewhere, the login belongs to the folder in which the agent runs its commands.
  const workspace =
    workspaceDir === undefined ? ".atelier" : shellQuote(workspaceDir, system);
  const getKey =
    workspaceDir === undefined
      ? `atelier auth request-from ${url} --workspace ${workspace}`
      : `atelier auth request --workspace ${workspace}`;
  const listen = [
    `atelier listen --agent ${id}`,
    ...(name === id ? [] : [`--name ${shellQuote(name, system)}`]),
    ...roles.map((r) => `--role ${r.id}`),
    ...(input.shared ? ["--shared"] : []),
    `--initiative ${initiative.id}`,
    `--workspace ${workspace}`,
    "--once",
  ].join(" ");
  const shells = shellNote(`${workspaceDir ?? ""}${name}`, system);
  const steps = [
    ...(shells ? [`Run all commands${shells}.`] : []),
    ...(workspaceDir === undefined
      ? [
          "Run all commands in the folder of the project where you are now. It needs no `.atelier` folder, because Atelier runs on another machine. The commands find it through the login of this folder.",
        ]
      : []),
    `Get a key: \`${getKey}\`\n   It prints a code and waits. Show me the code, and I type it at ${url}/allow. If this machine is signed in already, the command says so and ends.`,
    `Read your instructions: \`atelier --skill --workspace ${workspace}\``,
    `Listen for my signals: \`${listen}\`\n   It ends when a signal arrives, and its output is the signal. If you are told when a background command ends, run it in the background. Otherwise run it in the foreground and wait, with no time limit if you can. If it is stopped before a signal arrives, start it again.`,
    "Do the tasks of the signal, finish each one as the instructions say, and then listen again. Go on until I tell you to stop.",
  ];
  return [
    `Work with me through Software Atelier on the initiative "${initiative.title}" (${initiative.id}). Your name there is ${name}. I send you tasks from Atelier at ${url}, and I see your results there.`,
    "",
    ...steps.map((step, i) => `${i + 1}. ${step}`),
    ...(roles.length > 0
      ? [
          "",
          "You have these roles, and I can also choose you for other tasks:",
          ...roles.map((r) => `- ${r.id}: ${r.work}`),
        ]
      : []),
  ].join("\n");
}

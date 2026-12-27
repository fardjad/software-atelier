/** What the user gives to an agent of their own, so that it works for one initiative. */
import { externalAgentIdFrom } from "../../../../model/external-agents.ts";
import { shellQuote } from "../../../../model/shell-quote.ts";

export function connectPrompt(input: {
  /** What the user calls the agent. */
  readonly name: string;
  /** Without any, the agent can do everything. */
  readonly capabilities: readonly {
    readonly id: string;
    readonly description: string;
  }[];
  readonly initiative: { readonly id: string; readonly title: string };
  readonly workspaceDir: string;
  readonly url: string;
}): string {
  const { capabilities, initiative } = input;
  const name = input.name.trim();
  const id = externalAgentIdFrom(name);
  const workspace = shellQuote(input.workspaceDir);
  const listen = [
    `atelier listen --agent ${id}`,
    ...(name === id ? [] : [`--name ${shellQuote(name)}`]),
    ...capabilities.map((c) => `--can ${c.id}`),
    `--initiative ${initiative.id}`,
    `--workspace ${workspace}`,
    "--once",
  ].join(" ");
  return [
    `Work with me through Software Atelier on the initiative "${initiative.title}" (${initiative.id}). Your name there is ${name}. I send you tasks from the web app at ${input.url}, and I see your results there.`,
    "",
    `1. Read your instructions: \`atelier --skill --workspace ${workspace}\``,
    `2. Listen for my signals: \`${listen}\``,
    "   It ends when a signal arrives, and its output is the signal. If you are told when a background command ends, run it in the background. Otherwise run it in the foreground and wait, with no time limit if you can. If it is stopped before a signal arrives, start it again.",
    "3. Do the tasks of the signal, finish each one as the instructions say, and then listen again. Go on until I tell you to stop.",
    ...(capabilities.length > 0
      ? [
          "",
          "You do this kind of work, and I can also choose you for other tasks:",
          ...capabilities.map((c) => `- ${c.id}: ${c.description}`),
        ]
      : []),
  ].join("\n");
}

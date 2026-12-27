/** What the user gives to an agent of their own, so that it works for one initiative. */

import { shellQuote } from "../../../../model/shell-quote.ts";

export interface AgentKind {
  readonly id: string;
  readonly name: string;
  /** It goes on while a command runs, and hears when that ends. */
  readonly inBackground?: boolean;
}

export const AGENT_KINDS: readonly AgentKind[] = [
  { id: "claude-code", name: "Claude Code", inBackground: true },
  { id: "codex", name: "Codex" },
  { id: "my-agent", name: "Another agent" },
];

export function connectPrompt(input: {
  readonly kind: AgentKind;
  /** Without any, the agent can do everything. */
  readonly capabilities: readonly {
    readonly id: string;
    readonly description: string;
  }[];
  readonly initiative: { readonly id: string; readonly title: string };
  readonly workspaceDir: string;
  readonly url: string;
}): string {
  const { kind, capabilities, initiative } = input;
  const workspace = shellQuote(input.workspaceDir);
  const isNamed = kind.id !== "my-agent";
  // Two agents of one kind can do different work, so the work is part of the name.
  const work = capabilities.map((c) => c.id);
  const id = [kind.id, ...work].join("-");
  const name =
    work.length > 0 ? `${kind.name} (${work.join(", ")})` : kind.name;
  const listen = [
    `atelier listen --agent ${id}`,
    ...(isNamed ? [`--name ${shellQuote(name)}`] : []),
    ...work.map((c) => `--can ${c}`),
    `--initiative ${initiative.id}`,
    `--workspace ${workspace}`,
    "--once",
  ].join(" ");
  const inForeground =
    "Run it in the foreground, wait until it ends, and set no time limit if you can. If it is stopped before a signal arrives, start it again.";
  return [
    `Work with me through Software Atelier on the initiative "${initiative.title}" (${initiative.id}). I send you tasks from the web app at ${input.url}, and I see your results there.`,
    "",
    `1. Read your instructions: \`atelier --skill --workspace ${workspace}\``,
    `2. Listen for my signals: \`${listen}\``,
    `   ${kind.inBackground ? "Run it in the background. It ends when a signal arrives, and its output is the signal." : `It ends when a signal arrives, and its output is the signal. ${inForeground}`}`,
    "3. Do the tasks of the signal, finish each one as the instructions say, and then listen again. Go on until I tell you to stop.",
    ...(isNamed
      ? []
      : [
          "",
          "Replace `my-agent` with a short name for yourself, in lowercase letters and dashes. Use the same name each time.",
        ]),
    ...(capabilities.length > 0
      ? [
          "",
          "You do this kind of work, and I can also choose you for other tasks:",
          ...capabilities.map((c) => `- ${c.id}: ${c.description}`),
        ]
      : []),
  ].join("\n");
}

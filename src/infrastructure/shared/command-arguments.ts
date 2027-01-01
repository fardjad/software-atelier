import { parseArgs } from "node:util";
import { actionsOf, isCoreCommand } from "../../application/extending/index.ts";
import type { PlaybookBundle } from "../../model/index.ts";
import { unknownCommand } from "./command-line.ts";
import { OPTIONS, type Values } from "./options.ts";
import { resultOptionsOf } from "./result-fields.ts";

const WORKSPACE_COMMANDS = {
  serve: true,
  init: true,
  finish: true,
  "signal renew": true,
  "playbook list": true,
  "initiative list": true,
  "initiative create": true,
  "initiative open": true,
  "recovery activate": true,
  "auth login": true,
  "auth request": true,
  "auth request-from": true,
  "auth whoami": true,
  "auth logout": true,
} as const;

/** Whether a command is about the workspace, or finds its initiative itself. */
export const isWorkspaceCommand = (name: string): boolean =>
  Object.hasOwn(WORKSPACE_COMMANDS, name);

/** Where an option is in the arguments after the command. */
export interface OptionPlace {
  readonly index: number;
  readonly value: string | undefined;
  readonly inlineValue: boolean | undefined;
}

export interface CommandArguments {
  readonly action: string;
  readonly name: string;
  readonly args: readonly string[];
  readonly values: Values;
  readonly optionProblem: Error | undefined;
  readonly json: OptionPlace | undefined;
}

export function parseCommand(
  command: string,
  args: readonly string[],
  bundles: readonly PlaybookBundle[],
  preliminary = false,
): CommandArguments {
  const options = {
    ...Object.fromEntries(
      resultOptionsOf(bundles).map(
        ({ name }) => [name, { type: "string", multiple: true }] as const,
      ),
    ),
    ...OPTIONS.options,
  };
  const parse = (strict: boolean) =>
    parseArgs({ args, options, allowPositionals: true, tokens: true, strict });
  const core = isCoreCommand(command);
  let optionProblem: Error | undefined;
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(true);
  } catch (err) {
    const [reason] = (err as Error).message.split(". ");
    optionProblem = new Error(
      `${reason}. \`atelier --help\` lists all options.`,
    );
    if (core && !(preliminary && command === "finish")) throw optionProblem;
    parsed = parse(false);
  }
  const values = parsed.values as Values;
  const actions = actionsOf(command);
  const [action = "", ...others] = parsed.positionals;
  if (actions.length > 0 && !actions.includes(action) && !values.help) {
    throw unknownCommand(action ? [command, action] : [command]);
  }
  const name = actions.length > 0 ? `${command} ${action}` : command;
  return {
    action,
    name,
    args: actions.length > 0 ? others : parsed.positionals,
    values,
    optionProblem,
    json: parsed.tokens
      .flatMap((token) =>
        token.kind === "option" && token.name === "json" ? [token] : [],
      )
      .at(-1),
  };
}

/** Which one `initiative open` means. What may see it and what opens it have to agree on this. */
export const initiativeToOpen = (
  args: readonly string[],
  values: Values,
): string | undefined => values.id ?? args[0];

export function checkCommandScope(name: string, values: Values): void {
  if (values.format && values.format !== "json" && values.format !== "text") {
    throw new Error("--format must be json or text.");
  }
  const isExport = name === "serve" && values.export !== undefined;
  if (
    values.initiative !== undefined &&
    isWorkspaceCommand(name) &&
    !isExport
  ) {
    throw new Error(`"${name}" does not take --initiative.`);
  }
  // Otherwise it could seem to allow them for a web app, which keeps running.
  if (values["allow-extensions"] && !isExport) {
    throw new Error("--allow-extensions works only with `serve --export`.");
  }
  if (isExport && !values.export) {
    throw new Error("Required: --export <dir>");
  }
}

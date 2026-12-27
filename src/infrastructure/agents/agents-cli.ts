/** `atelier agents`: reads and changes what each agent may use, without the browser. */
import { changeTools, listTools } from "./agent-tools.ts";
import { readSettings, settingsPath, writeSettings } from "./settings-file.ts";

export const AGENTS_USAGE = `Usage: atelier agents list [--format json]
       atelier agents tools [<agent>,...|all] [--format json]
       atelier agents set-tools <agent>,...|all [--disable <name>,...] [--enable <name>,...] [--format json]
Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>. A * matches anything. --disable applies first.`;

const split = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

export function runAgentsCommand(options: {
  readonly workspaceDir: string;
  readonly args: readonly string[];
  readonly enable: string | undefined;
  readonly disable: string | undefined;
  readonly json: boolean;
}): string {
  const [action, who, ...extra] = options.args;
  const enable = split(options.enable);
  const disable = split(options.disable);
  const changes = enable.length + disable.length > 0;
  if (
    extra.length > 0 ||
    !(action === "tools" ? !changes : action === "set-tools" && who && changes)
  ) {
    throw new Error(AGENTS_USAGE);
  }
  const path = settingsPath(options.workspaceDir);
  const { settings, known } = readSettings(path);
  const ids =
    who === undefined || who === "all" ? Object.keys(settings) : split(who);
  const next = { ...settings };
  for (const id of ids) {
    const own = settings[id];
    if (!own) {
      throw new Error(
        `There is no agent "${id}". The agents are ${Object.keys(settings).join(", ")}.`,
      );
    }
    next[id] = changeTools(own, known, { enable, disable });
  }
  // Nothing is saved if one of the names is wrong.
  if (changes) writeSettings(path, { settings: next, known });

  const result = ids.flatMap((agent) => {
    const own = next[agent];
    return own ? [{ agent, tools: listTools(own, known) }] : [];
  });
  if (options.json) return JSON.stringify(result, null, 2);
  return result
    .map(({ agent, tools }) =>
      [
        agent,
        ...tools.map(({ name, state, onThisMachine, tools: own }) => {
          const on = own?.filter((t) => t.on).map((t) => t.name);
          return [
            `  ${state.padEnd(5)}${name}`,
            ...(state === "some" ? [` (only ${on?.join(", ")})`] : []),
            ...(onThisMachine ? [] : [" (not on this machine)"]),
          ].join("");
        }),
      ].join("\n"),
    )
    .join("\n");
}

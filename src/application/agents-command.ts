/** `atelier agents`: reads and changes what each agent may use, without the browser. */
import { changeTools, listTools } from "./agent-tools.ts";
import type { AtelierService } from "./atelier-service.ts";

export const AGENTS_USAGE = `Usage: atelier agents list [--format json]
       atelier agents tools [<agent>,...|all] [--format json]
       atelier agents set-tools <agent>,...|all [--disable <name>,...] [--enable <name>,...] [--format json]
Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>. A * matches anything. --disable applies first.`;

const split = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

export async function runAgentsCommand(options: {
  readonly service: AtelierService;
  readonly args: readonly string[];
  readonly enable: string | undefined;
  readonly disable: string | undefined;
  readonly json: boolean;
}): Promise<string> {
  const { service } = options;
  const [action, who, ...extra] = options.args;
  if (action === "list" && options.args.length === 1) {
    const catalog = await service.listAgents();
    const { id: here } = await service.getConfig();
    const external = (await service.listExternalAgents()).filter(
      (a) => a.initiativeId === here,
    );
    return options.json
      ? JSON.stringify({ ...catalog, external }, null, 2)
      : [
          ...catalog.agents.map(
            (a) => `${a.id} (${a.capabilities.join(", ")}): ${a.work}`,
          ),
          ...external.map(
            (a) =>
              `${a.id} (${a.capabilities?.join(", ") ?? "everything"}): your own agent, ${a.status}`,
          ),
        ].join("\n");
  }
  const enable = split(options.enable);
  const disable = split(options.disable);
  const changes = enable.length + disable.length > 0;
  if (
    extra.length > 0 ||
    !(action === "tools" ? !changes : action === "set-tools" && who && changes)
  ) {
    throw new Error(AGENTS_USAGE);
  }
  const known = await service.getKnownTools();
  const all = await service.listAgentSettings();
  const ids =
    who === undefined || who === "all" ? Object.keys(all) : split(who);
  for (const id of ids) {
    if (all[id]) continue;
    throw new Error(
      `There is no agent "${id}". The agents are ${Object.keys(all).join(", ")}.`,
    );
  }
  const next = changes
    ? // Nothing is saved if one of the names is wrong.
      await service.changeSharedSettings(ids, (own) =>
        changeTools(own, known, { enable, disable }),
      )
    : all;

  const result = ids.flatMap((agent) => {
    const own = next[agent]?.shared;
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

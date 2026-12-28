/** `atelier role` and `atelier agent`: what roles there are, and what each one may use. */
import type { RoleCatalog } from "../model/index.ts";
import { changeTools, listTools } from "./agent-tools.ts";
import type { AtelierService } from "./atelier-service.ts";

export const ROLE_USAGE = `Usage: atelier role list [--format json]
       atelier role tools [<role>,...|all] [--format json]
       atelier role set-tools <role>,...|all [--disable <name>,...] [--enable <name>,...] [--format json]
Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>. A * matches anything. --disable applies first.`;

const split = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

/** Your own agents, such as Claude Code. */
export async function listExternalAgentsText(
  service: AtelierService,
  json: boolean,
): Promise<string> {
  const { id: here } = await service.getInitiative();
  const agents = (await service.listExternalAgents()).filter(
    (a) => a.initiativeId === here,
  );
  if (json) return JSON.stringify({ agents }, null, 2);
  return (
    agents
      .map(
        (a) =>
          `${a.id} (${a.name}): ${a.roles?.join(", ") ?? "all roles"}, ${a.status}`,
      )
      .join("\n") ||
    "No agent of yours has listened for this initiative yet. The page Agents has the command for it."
  );
}

/** The roles of Core first, and then those of each Playbook and extension. */
const rolesText = ({ roles }: RoleCatalog): string =>
  [...new Set(roles.map((r) => r.playbook))]
    .map((from) =>
      [
        from ? `From ${from}:` : "From Core:",
        ...roles
          .filter((r) => r.playbook === from)
          .map((r) => `  ${r.id}: ${r.work}`),
      ].join("\n"),
    )
    .join("\n\n");

export async function runRoleCommand(options: {
  readonly service: AtelierService;
  readonly action: string;
  readonly args: readonly string[];
  readonly enable: string | undefined;
  readonly disable: string | undefined;
  readonly json: boolean;
}): Promise<string> {
  const { service, action } = options;
  const [who, ...extra] = options.args;
  if (action === "list" && who === undefined) {
    const catalog = await service.listRoles();
    return options.json ? JSON.stringify(catalog, null, 2) : rolesText(catalog);
  }
  const enable = split(options.enable);
  const disable = split(options.disable);
  const changes = enable.length + disable.length > 0;
  if (
    extra.length > 0 ||
    !(action === "tools" ? !changes : action === "set-tools" && who && changes)
  ) {
    throw new Error(ROLE_USAGE);
  }
  const known = await service.getKnownTools();
  const all = await service.listRoleSettings();
  const ids =
    who === undefined || who === "all" ? Object.keys(all) : split(who);
  for (const id of ids) {
    if (all[id]) continue;
    throw new Error(
      `There is no role "${id}". The roles are ${Object.keys(all).join(", ")}.`,
    );
  }
  const next = changes
    ? // Nothing is saved if one of the names is wrong.
      await service.changeSharedSettings(ids, (own) =>
        changeTools(own, known, { enable, disable }),
      )
    : all;

  const result = ids.flatMap((role) => {
    const own = next[role]?.shared;
    return own ? [{ role, tools: listTools(own, known) }] : [];
  });
  if (options.json) return JSON.stringify(result, null, 2);
  return result
    .map(({ role, tools }) =>
      [
        role,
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

/** `atelier role` and `atelier agent`: what roles there are, and what each one may use. */

import { changeTools, listTools } from "../../application/agents/index.ts";
import { commandNameOf, type RoleCatalog } from "../../model/index.ts";
import type { UseCases } from "../shared/atelier.ts";
import { cliList, type ListView, listView } from "./cli-text.ts";

export const ROLE_USAGE = `Usage: atelier role list [--format json]
       atelier role tools [<role>,...|all] [--format json]
       atelier role set-tools <role>,...|all [--disable <name>,...] [--enable <name>,...] [--format json]
Names: skill:<skill>, mcp:<server>, mcp:<server>/<tool>, extension:<name>. A * matches anything. --disable applies first.
Extensions of Pi can run any code. They are off until you turn them on, only for you, and only by a name that starts with extension:.`;

const split = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

/** External agents, such as Claude Code. */
export async function listExternalAgentsText(
  useCases: UseCases,
  json: boolean,
  view: ListView = listView(undefined, false),
): Promise<string> {
  const { id: here } = await useCases.manageInitiatives.getInitiative();
  const agents = (
    await useCases.manageExternalAgents.listExternalAgents()
  ).filter((a) => a.initiativeId === here);
  if (json) return JSON.stringify({ agents }, null, 2);
  return cliList(view, {
    entries: agents.map(
      (a) =>
        `${commandNameOf(a.id)} (${a.name}${a.owner ? `, ${a.shared ? "shared by" : "private to"} ${a.owner.name}` : ""}): ${a.roles?.join(", ") ?? "all roles"}, ${a.status}`,
    ),
    what: "External agents",
    empty:
      "No external agent has listened for this initiative yet. The page Agents has the command for it.",
  });
}

/** Lines under headings. A page that starts below a heading repeats it. */
function groupedText(
  items: readonly { readonly group: string; readonly line: string }[],
  what: string,
  view: ListView,
): string {
  return cliList(view, {
    entries: items.map(({ group, line }, i) => {
      const continued = group === items[i - 1]?.group;
      if (!continued) return `${i > 0 ? "\n" : ""}${group}\n${line}`;
      return i === (view.from ?? 1) - 1
        ? `${group} (continued)\n${line}`
        : line;
    }),
    what,
    empty: "There are none.",
  });
}

/** The roles of Core first, and then those of each Playbook and extension. */
const rolesText = ({ roles }: RoleCatalog, view: ListView): string =>
  groupedText(
    [...new Set(roles.map((r) => r.playbook))].flatMap((from) =>
      roles
        .filter((r) => r.playbook === from)
        .map((r) => ({
          group: from ? `From ${from}:` : "From Core:",
          line: `  ${r.id}: ${r.work}`,
        })),
    ),
    "Roles",
    view,
  );

export async function runRoleCommand(options: {
  readonly useCases: UseCases;
  readonly action: string;
  readonly args: readonly string[];
  readonly enable: string | undefined;
  readonly disable: string | undefined;
  readonly json: boolean;
  readonly view?: ListView;
}): Promise<string> {
  const { useCases, action, view = listView(undefined, false) } = options;
  const [who, ...extra] = options.args;
  if (action === "list" && who === undefined) {
    const catalog = await useCases.manageRoles.listRoles();
    return options.json
      ? JSON.stringify(catalog, null, 2)
      : rolesText(catalog, view);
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
  const known = await useCases.manageRoles.getKnownTools();
  const all = await useCases.manageRoles.listRoleSettings();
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
      await useCases.manageRoles.changeRoleTools(ids, (own) =>
        changeTools(own, known, { enable, disable }),
      )
    : all;

  const result = ids.flatMap((role) => {
    const own = next[role];
    return own
      ? [
          {
            role,
            tools: listTools(
              { ...own.shared, extensionsOn: own.settings.extensionsOn },
              known,
            ),
          },
        ]
      : [];
  });
  if (options.json) return JSON.stringify(result, null, 2);
  return groupedText(
    result.flatMap(({ role, tools }) =>
      tools.length === 0
        ? [
            {
              group: role,
              line: "  no skills, MCP servers, or extensions are known",
            },
          ]
        : tools.map(({ name, state, onThisMachine, tools: own }) => {
            const on = own?.filter((t) => t.on).map((t) => t.name);
            return {
              group: role,
              line: [
                `  ${state.padEnd(5)}${name}`,
                ...(state === "some" ? [` (only ${on?.join(", ")})`] : []),
                ...(onThisMachine ? [] : [" (not on this machine)"]),
              ].join(""),
            };
          }),
    ),
    "Tools of the roles",
    view,
  );
}

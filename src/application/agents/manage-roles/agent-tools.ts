/**
 * Turns skills, MCP servers, single tools, and extensions of Pi on or off by name, for the CLI.
 * The names are `skill:<skill>`, `mcp:<server>`, `mcp:<server>/<tool>`, and `extension:<name>`,
 * and `*` matches anything.
 */
import type { RunSettings } from "../../../model/index.ts";

export type ToolSettings = Pick<
  RunSettings,
  "skillsOff" | "mcpTools" | "extensionsOn"
>;

/** What was found on this machine. */
export interface KnownTools {
  readonly skills: readonly string[];
  /** By server. Empty if the server was never connected. */
  readonly mcpTools: Readonly<Record<string, readonly string[]>>;
  /** The extensions of the setup of Pi, by the name of the file or folder. */
  readonly extensions: readonly string[];
}

export interface ToolState {
  /** The name to use when you change it. */
  readonly name: string;
  readonly state: "on" | "some" | "off";
  /** False if only others have it. */
  readonly onThisMachine: boolean;
  /** Only for MCP servers. */
  readonly tools?: readonly { readonly name: string; readonly on: boolean }[];
}

const union = (a: readonly string[], b: readonly string[]) => [
  ...new Set([...a, ...b]),
];

export function listTools(
  { skillsOff, mcpTools, extensionsOn }: ToolSettings,
  known: KnownTools,
): readonly ToolState[] {
  return [
    ...union(known.skills, skillsOff).map((skill) => ({
      name: `skill:${skill}`,
      state: skillsOff.includes(skill) ? ("off" as const) : ("on" as const),
      onThisMachine: known.skills.includes(skill),
    })),
    ...union(Object.keys(known.mcpTools), Object.keys(mcpTools)).map(
      (server) => {
        const chosen = mcpTools[server];
        return {
          name: `mcp:${server}`,
          state:
            chosen === undefined
              ? ("on" as const)
              : chosen.length > 0
                ? ("some" as const)
                : ("off" as const),
          onThisMachine: known.mcpTools[server] !== undefined,
          tools: union(known.mcpTools[server] ?? [], chosen ?? []).map(
            (tool) => ({
              name: `mcp:${server}/${tool}`,
              on: chosen === undefined || chosen.includes(tool),
            }),
          ),
        };
      },
    ),
    ...union(known.extensions, extensionsOn).map((extension) => ({
      name: `extension:${extension}`,
      state: extensionsOn.includes(extension)
        ? ("on" as const)
        : ("off" as const),
      onThisMachine: known.extensions.includes(extension),
    })),
  ];
}

function matcher(pattern: string): (name: string) => boolean {
  const parts = pattern.split("*").map((p) => RegExp.escape(p));
  const expression = new RegExp(`^${parts.join(".*")}$`);
  return (name) => expression.test(name);
}

/** Applies one name or pattern. Throws if it matches nothing, so a typo does not go unnoticed. */
function applyOne<T extends ToolSettings>(
  settings: T,
  known: KnownTools,
  pattern: string,
  on: boolean,
): T {
  const all = listTools(settings, known);
  const slash = pattern.startsWith("mcp:") ? pattern.indexOf("/") : -1;
  // All tools of a server is the server itself, which includes tools that it adds later.
  const whole = slash < 0 || pattern.slice(slash) === "/*";
  const matches = matcher(
    whole && slash > 0 ? pattern.slice(0, slash) : pattern,
  );
  const mcpTools: Record<string, readonly string[]> = { ...settings.mcpTools };
  let skillsOff = settings.skillsOff;
  let extensionsOn = settings.extensionsOn;
  let found = false;
  for (const { name, tools } of all) {
    const own = name.slice(name.indexOf(":") + 1);
    if (whole) {
      if (!matches(name)) continue;
      const isExtension = name.startsWith("extension:");
      // It runs code, so a broad pattern such as `*` does not turn it on.
      if (isExtension && on && !pattern.startsWith("extension:")) continue;
      found = true;
      if (isExtension) {
        extensionsOn = extensionsOn.filter((e) => e !== own);
        if (on) extensionsOn = [...extensionsOn, own].sort();
      } else if (tools) {
        if (on) delete mcpTools[own];
        else mcpTools[own] = [];
      } else {
        skillsOff = skillsOff.filter((s) => s !== own);
        if (!on) skillsOff = [...skillsOff, own].sort();
      }
      continue;
    }
    const hit = tools?.filter((t) => matches(t.name)) ?? [];
    if (!tools || hit.length === 0) continue;
    found = true;
    // Without a choice, all tools are on, also new ones. It stays like this.
    if (on && mcpTools[own] === undefined) continue;
    mcpTools[own] = tools
      .filter((t) => (hit.includes(t) ? on : t.on))
      .map((t) => t.name.slice(name.length + 1));
  }
  if (!found) {
    throw new Error(
      `Nothing matches "${pattern}". "atelier role tools" lists all names. The tools of an MCP server are known after it was connected once.`,
    );
  }
  return { ...settings, skillsOff, mcpTools, extensionsOn };
}

/** Turns things off first, so `mcp:docs` off and `mcp:docs/read` on leaves only `read`. */
export function changeTools<T extends ToolSettings>(
  settings: T,
  known: KnownTools,
  change: {
    readonly disable: readonly string[];
    readonly enable: readonly string[];
  },
): T {
  let next = settings;
  for (const name of change.disable) next = applyOne(next, known, name, false);
  for (const name of change.enable) next = applyOne(next, known, name, true);
  return next;
}

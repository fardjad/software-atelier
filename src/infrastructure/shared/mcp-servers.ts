/**
 * The MCP servers from the setup of Pi, without what the settings of the agent turn off. The
 * controller loads this too, so it must not load the SDK of Pi and takes only types from it.
 */
import { join } from "node:path";
import type {
  LoadedMcpConfig,
  McpServerConfig,
  McpServerEntry,
} from "@earendil-works/pi-coding-agent";
import type { RoleSettings } from "../../model/index.ts";
import { DISK, type Disk } from "../adapters/persistence/disk.ts";

type Json = Readonly<Record<string, unknown>>;
type McpTools = RoleSettings["mcpTools"];

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a project may change about a server that the user has. */
const PROJECT_CHANGES = ["enabled", "exposure", "toolExposure"];

const isServer = (value: Json): boolean =>
  typeof value.command === "string" || typeof value.url === "string";

/** Reads the same files as Pi, and the project wins. Pi does not export its own reader. */
export function readServers(
  piDir: string,
  cwd: string,
  trusted: boolean,
  disk: Disk = DISK,
): LoadedMcpConfig {
  const servers = new Map<string, McpServerEntry>();
  const errors: string[] = [];
  const read = (path: string, scope: "global" | "project") => {
    let text: string;
    try {
      text = disk.readNow(path);
    } catch {
      return;
    }
    let found: Json;
    try {
      const json = JSON.parse(text.replace(/^\uFEFF/, ""));
      found = isObject(json?.mcpServers) ? json.mcpServers : {};
    } catch {
      // The message of the parser can quote a secret.
      errors.push(`${path} is not valid JSON`);
      return;
    }
    for (const [name, value] of Object.entries(found)) {
      const before = servers.get(name);
      if (!isObject(value)) {
        errors.push(`${path}: "${name}" is not valid`);
      } else if (isServer(value)) {
        if (scope === "project" && value.auth) {
          errors.push(`${path}: "${name}" may not choose a login`);
          continue;
        }
        const config = value as unknown as McpServerConfig;
        servers.set(name, { name, config, source: path, scope });
      } else if (scope === "project" && before) {
        const changes = Object.fromEntries(
          Object.entries(value).filter(([key]) =>
            PROJECT_CHANGES.includes(key),
          ),
        );
        const config = { ...before.config, ...changes } as McpServerConfig;
        servers.set(name, { ...before, config });
      } else {
        errors.push(`${path}: "${name}" needs a command or an address`);
      }
    }
  };
  read(join(piDir, "mcp.json"), "global");
  if (trusted) read(join(cwd, ".pi", "mcp.json"), "project");
  return { servers: [...servers.values()], errors };
}

const matches = (pattern: string, name: string): boolean =>
  new RegExp(
    `^${pattern
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  ).test(name);

/** Leaves out servers that are off. A choice of tools hides all others, also new ones. */
export function allowedServers(
  { servers, ...rest }: LoadedMcpConfig,
  mcpTools: McpTools,
  environment: Readonly<Record<string, string>>,
): LoadedMcpConfig {
  return {
    ...rest,
    servers: servers.flatMap((entry) => {
      const chosen = mcpTools[entry.name];
      if (chosen?.length === 0) return [];
      const own =
        "command" in entry.config
          ? {
              ...entry.config,
              env: { ...entry.config.env, ...environment },
            }
          : entry.config;
      if (!chosen) return [{ ...entry, config: own }];
      const { exposure = "codemode", toolExposure = {} } = own;
      const exposureOf = (tool: string) =>
        toolExposure[tool] ??
        Object.entries(toolExposure).find(([p]) => matches(p, tool))?.[1] ??
        exposure;
      const config = {
        ...own,
        exposure: "hidden",
        toolExposure: Object.fromEntries(
          chosen.map((tool) => [tool, exposureOf(tool)]),
        ),
      } as McpServerConfig;
      return [{ ...entry, config }];
    }),
  };
}

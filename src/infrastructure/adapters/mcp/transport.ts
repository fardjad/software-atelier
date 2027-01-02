/** Connects to an MCP server, and ends everything that one on this machine started. */
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  type AuthProvider,
  type McpTransport,
  StdioTransport,
  type StdioTransportOptions,
  StreamableHttpTransport,
} from "@earendil-works/pi-mcp";
import type { readServers } from "../../shared/mcp-servers.ts";
import { readConfigValue } from "./config-value.ts";

/** Takes the process of a server that just started. The result ends what is left of it. */
export type HoldServer = (pid: number) => () => void;

/**
 * Pi ends the processes of a server as long as their parents lead to them. On Windows, that misses
 * what a program of Git Bash started, and what is left when the first process ends.
 */
class HeldTransport extends StdioTransport {
  readonly #hold: HoldServer;
  #release = () => {};

  constructor(options: StdioTransportOptions, hold: HoldServer) {
    super(options);
    this.#hold = hold;
    this.onClose(() => this.#release());
  }

  override async start(): Promise<void> {
    const started = super.start();
    // Before the server can start something itself.
    if (this.pid !== undefined) this.#release = this.#hold(this.pid);
    await started;
  }

  override async close(): Promise<void> {
    try {
      await super.close();
    } finally {
      this.#release();
    }
  }
}

const expandHome = (path: string): string =>
  path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;

export function createTransport(
  { config, name }: ReturnType<typeof readServers>["servers"][number],
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly authProvider?: AuthProvider | undefined;
    readonly hold: HoldServer;
  },
): McpTransport {
  const { cwd, env, authProvider, hold } = options;
  const read = (values: Readonly<Record<string, string>> | undefined) =>
    Object.fromEntries(
      Object.entries(values ?? {}).map(([key, value]) => [
        key,
        readConfigValue(value, `"${key}" of ${name}`, env),
      ]),
    );
  if ("url" in config) {
    return new StreamableHttpTransport({
      url: config.url,
      headers: read(config.headers),
      ...(authProvider ? { authProvider } : {}),
    });
  }
  return new HeldTransport(
    {
      command: expandHome(config.command),
      args: (config.args ?? []).map(expandHome),
      cwd: resolve(cwd, expandHome(config.cwd ?? ".")),
      env: { ...(env as Record<string, string>), ...read(config.env) },
      inheritEnv: false,
      stderr: "pipe",
    },
    hold,
  );
}

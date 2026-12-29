/** What the controller needs from the MCP servers. It does not know the client behind this. */
import type { McpServer } from "../../protocol/agents.ts";

export interface McpConnections {
  /** Reads the configuration again, and checks all servers. */
  readonly open: (trusted: boolean) => Promise<void>;
  readonly state: () => readonly McpServer[];
  /** What is wrong in the configuration. */
  readonly problems: () => readonly string[];
  readonly signIn: (name: string) => Promise<void>;
  readonly signOut: (name: string) => Promise<void>;
  readonly check: (name: string) => Promise<void>;
  /** The current token of a server, or null if you are not signed in. */
  readonly token: (name: string, url: string) => Promise<string | null>;
  /** Call this when a server refused a token. Afterwards, `token` gives a new one if there is one. */
  readonly refuse: (name: string, url: string, token: string) => Promise<void>;
  readonly stop: () => void;
}

export interface McpEvents {
  readonly onChange: () => void;
  /** Somebody signed in to this server or out of it. */
  readonly onLogin: (name: string) => void;
}

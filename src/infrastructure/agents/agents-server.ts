/** Connects the browser to the agents: one socket for the state, and one for each open console. */
import { mkdirSync, watch } from "node:fs";
import { dirname } from "node:path";
import type { Server, WebSocketHandler } from "bun";
import { startInstanceProcess } from "./instance-process.ts";
import { agentActionSchema, consoleMessageSchema } from "./model.ts";
import {
  readSettings,
  SETTINGS_FILE,
  settingsPath,
  writeSettings,
} from "./settings-file.ts";
import { type ConsoleConnection, createAgentSimulation } from "./simulation.ts";

const PATH = "/api/agents/";
const PUBLISH_MS = 60;
/** The instances use memory, so they end when nobody has Atelier open. */
const STOP_AFTER_MS = 2 * 60_000;

export type AgentsSocketData =
  | { readonly kind: "state" }
  | {
      readonly kind: "console";
      readonly instanceId: string;
      connection?: ConsoleConnection;
    };

export interface AgentsServer {
  /** Null if the request is for something else. The caller checks that it is local. */
  readonly upgrade: (
    request: Request,
    server: Server<AgentsSocketData>,
  ) => Response | undefined | null;
  readonly websocket: WebSocketHandler<AgentsSocketData>;
  readonly close: () => void;
}

export function createAgentsServer(workspaceDir: string): AgentsServer {
  const cwd = dirname(workspaceDir);
  const path = settingsPath(workspaceDir);
  let saved = JSON.stringify(readSettings(path));
  const watching = new Set<Bun.ServerWebSocket<AgentsSocketData>>();
  let publishing: ReturnType<typeof setTimeout> | undefined;
  let stopping: ReturnType<typeof setTimeout> | undefined;
  let last = "";

  /** Saves what the browser changed, and the tools of servers that were connected. */
  const save = () => {
    const { settings, skills, mcpServers } = simulation.state();
    const content = {
      settings,
      known: {
        skills,
        mcpTools: Object.fromEntries(mcpServers.map((s) => [s.name, s.tools])),
      },
    };
    const text = JSON.stringify(content);
    if (text === saved) return;
    saved = text;
    writeSettings(path, content);
  };

  const publish = () => {
    save();
    publishing ??= setTimeout(() => {
      publishing = undefined;
      const state = JSON.stringify(simulation.state());
      if (state === last) return;
      last = state;
      for (const ws of watching) ws.send(state);
    }, PUBLISH_MS);
  };
  const simulation = createAgentSimulation({
    cwd,
    startInstance: startInstanceProcess,
    onChange: publish,
    settings: readSettings(path).settings,
  });
  mkdirSync(dirname(path), { recursive: true });
  const watcher = watch(dirname(path), (_event, file) => {
    if (file !== SETTINGS_FILE) return;
    const content = readSettings(path);
    const text = JSON.stringify(content);
    if (text === saved) return;
    saved = text;
    simulation.setSettings(content.settings);
  });

  return {
    upgrade: (request, server) => {
      const { pathname } = new URL(request.url);
      if (!pathname.startsWith(PATH)) return null;
      const [section, id] = pathname.slice(PATH.length).split("/");
      const data: AgentsSocketData | undefined =
        section === "state"
          ? { kind: "state" }
          : section === "console" && id
            ? { kind: "console", instanceId: decodeURIComponent(id) }
            : undefined;
      if (data && server.upgrade(request, { data })) return undefined;
      return new Response("Not Found", { status: 404 });
    },
    websocket: {
      maxPayloadLength: 1024 * 1024,
      open: (ws) => {
        const { data } = ws;
        if (data.kind === "state") {
          watching.add(ws);
          clearTimeout(stopping);
          simulation.start();
          ws.send(JSON.stringify(simulation.state()));
          return;
        }
        const connection = simulation.open(data.instanceId, {
          draw: (text) => ws.send(text),
          end: () => ws.close(4404, "This instance is not running"),
        });
        if (connection) data.connection = connection;
        else ws.close(4404, "This instance is not running");
      },
      message: (ws, message) => {
        let json: unknown;
        try {
          json = JSON.parse(String(message));
        } catch {
          return;
        }
        if (ws.data.kind === "state") {
          const action = agentActionSchema.safeParse(json);
          if (action.success) simulation.act(action.data);
          return;
        }
        const parsed = consoleMessageSchema.safeParse(json);
        if (!parsed.success) return;
        if (parsed.data.type === "input") {
          ws.data.connection?.input(parsed.data.data);
        } else {
          ws.data.connection?.resize(parsed.data.cols, parsed.data.rows);
        }
      },
      close: (ws) => {
        if (ws.data.kind === "console") {
          ws.data.connection?.close();
          return;
        }
        watching.delete(ws);
        if (watching.size > 0) return;
        stopping = setTimeout(() => simulation.stop(), STOP_AFTER_MS);
      },
    },
    close: () => {
      watcher.close();
      clearTimeout(publishing);
      clearTimeout(stopping);
      simulation.stop();
    },
  };
}

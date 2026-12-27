/** Connects the browser to the agents: one socket for the state, and one for each open console. */
import { dirname } from "node:path";
import type { Server, WebSocketHandler } from "bun";
import type { AtelierService } from "../../application/atelier-service.ts";
import type { EventBus } from "../../application/ports/event-bus.ts";
import type { AgentSettings, PersonalSettings } from "../../model/index.ts";
import { startInstanceProcess } from "./instance-process.ts";
import { agentActionSchema, consoleMessageSchema } from "./model.ts";
import { freshSettings } from "./simulated-tasks.ts";
import { type ConsoleConnection, createAgentSimulation } from "./simulation.ts";

const PATH = "/api/agents/";
const PUBLISH_MS = 60;
/** The instances use memory, so they end when nobody has Atelier open. */
const STOP_AFTER_MS = 2 * 60_000;

export type AgentsSocketData =
  | { readonly kind: "state"; readonly initiativeId: string }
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

export function createAgentsServer(
  workspaceDir: string,
  service: AtelierService,
  events: EventBus,
): AgentsServer {
  const cwd = dirname(workspaceDir);
  const watching = new Set<Bun.ServerWebSocket<AgentsSocketData>>();
  let publishing: ReturnType<typeof setTimeout> | undefined;
  let stopping: ReturnType<typeof setTimeout> | undefined;
  /**
   * The saved settings by initiative. They are real, unlike the rest of the state. Each tab gets
   * those of the initiative that it shows, so it never saves the values of another one.
   */
  const saved = new Map<
    string,
    {
      readonly settings: Readonly<Record<string, AgentSettings>>;
      readonly personal: Readonly<Record<string, PersonalSettings>>;
    }
  >();
  const last = new WeakMap<Bun.ServerWebSocket<AgentsSocketData>, string>();

  const publish = () => {
    publishing ??= setTimeout(() => {
      publishing = undefined;
      const state = simulation.state();
      for (const ws of watching) {
        if (ws.data.kind !== "state") continue;
        const own = saved.get(ws.data.initiativeId);
        // Its settings are still being read.
        if (!own) continue;
        const text = JSON.stringify({ ...state, ...own });
        if (text === last.get(ws)) continue;
        last.set(ws, text);
        ws.send(text);
      }
    }, PUBLISH_MS);
  };
  const simulation = createAgentSimulation({
    cwd,
    startInstance: startInstanceProcess,
    onChange: publish,
  });
  /** The simulation runs one set of agents, so it uses the initiative that was opened last. */
  let newest = "";
  const loadSettings = async (initiativeId: string) => {
    const all = Object.entries(
      await service.inInitiative(initiativeId, () =>
        service.listAgentSettings(),
      ),
    );
    const settings = Object.fromEntries(
      all.map(([id, own]) => [id, own.shared]),
    );
    const personal = Object.fromEntries(
      all.map(([id, own]) => [id, own.personal]),
    );
    saved.set(initiativeId, { settings, personal });
    if (initiativeId === newest) {
      const examples = freshSettings();
      simulation.setSettings(
        Object.fromEntries(
          Object.entries(settings).map(([id, own]) => [
            id,
            // Without a model there would be nothing to see.
            { ...own, model: own.model || (examples[id]?.model ?? "") },
          ]),
        ),
        personal,
      );
    }
    publish();
  };
  const report = (err: unknown) => console.error("[atelier]", err);
  const unsubscribe = events.subscribe(() => {
    const shown = new Set(
      [...watching].map((ws) =>
        ws.data.kind === "state" ? ws.data.initiativeId : "",
      ),
    );
    for (const id of shown) loadSettings(id).catch(report);
  });

  return {
    upgrade: (request, server) => {
      const { pathname, searchParams } = new URL(request.url);
      if (!pathname.startsWith(PATH)) return null;
      const [section, id] = pathname.slice(PATH.length).split("/");
      const data: AgentsSocketData | undefined =
        section === "state"
          ? {
              kind: "state",
              initiativeId: searchParams.get("initiative") ?? "",
            }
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
          newest = data.initiativeId;
          // The CLI needs the same names as the screen.
          const { skills, mcpServers } = simulation.state();
          const mcpTools = Object.fromEntries(
            mcpServers.map((s) => [s.name, s.tools]),
          );
          service.saveKnownTools({ skills, mcpTools }).catch(report);
          loadSettings(newest)
            .then(() => simulation.start())
            .catch(report);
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
      unsubscribe();
      clearTimeout(publishing);
      clearTimeout(stopping);
      simulation.stop();
    },
  };
}

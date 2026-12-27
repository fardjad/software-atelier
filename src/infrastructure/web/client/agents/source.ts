/** The agents as the server knows them. The server sends all of it after each change. */
import type { AgentAction, AgentsState } from "../../../agents/model.ts";
import { openSocket } from "../socket.ts";

/** Until the first message arrives. */
const LOADING: AgentsState = {
  connected: true,
  agents: [],
  settings: {},
  models: [],
  skills: [],
  mcpServers: [],
  sharedAccess: {
    address: "",
    source: "key",
    hasKey: false,
    status: "works",
    checkedAt: 0,
  },
  ownAccess: {},
  personal: {},
  keyExtensions: [],
  instances: [],
  groups: [],
};

export function agentsSocketUrl(path: string): string {
  const url = new URL(`/api/agents/${path}`, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.href;
}

let state = LOADING;
let socket: ReturnType<typeof openSocket> | undefined;
const listeners = new Set<() => void>();

export const agentsSource = {
  get: () => state,
  subscribe: (onChange: () => void) => {
    listeners.add(onChange);
    socket ??= openSocket("/api/agents/state", (data) => {
      state = JSON.parse(data) as AgentsState;
      for (const listener of listeners) listener();
    });
    return () => {
      listeners.delete(onChange);
      if (listeners.size > 0) return;
      socket?.close();
      socket = undefined;
    };
  },
  act: (action: AgentAction) => socket?.send(JSON.stringify(action)),
};

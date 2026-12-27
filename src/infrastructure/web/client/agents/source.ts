/** The agents as the server knows them. The server sends all of it after each change. */
import type { AgentAction, AgentsState } from "../../../agents/model.ts";
import {
  getShownInitiative,
  onShownInitiativeChange,
} from "../shown-initiative.ts";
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
let stopFollowing: (() => void) | undefined;
const listeners = new Set<() => void>();

const show = (next: AgentsState) => {
  state = next;
  for (const listener of listeners) listener();
};

/** The settings belong to an initiative, so each one has its own connection. */
function connect() {
  socket?.close();
  socket = undefined;
  if (state !== LOADING) show(LOADING);
  const initiative = getShownInitiative();
  if (!initiative) return;
  socket = openSocket(
    `/api/agents/state?initiative=${encodeURIComponent(initiative)}`,
    (data) => show(JSON.parse(data) as AgentsState),
  );
}

export const agentsSource = {
  get: () => state,
  subscribe: (onChange: () => void) => {
    listeners.add(onChange);
    if (!stopFollowing) {
      stopFollowing = onShownInitiativeChange(connect);
      connect();
    }
    return () => {
      listeners.delete(onChange);
      if (listeners.size > 0) return;
      stopFollowing?.();
      stopFollowing = undefined;
      socket?.close();
      socket = undefined;
    };
  },
  act: (action: AgentAction) => socket?.send(JSON.stringify(action)),
};

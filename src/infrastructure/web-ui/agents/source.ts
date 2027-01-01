/** The agents as the server knows them. The server sends all of it after each change. */
import {
  type AgentAction,
  type AgentsState,
  EMPTY_CONTROLLER_STATE,
  NO_USAGE,
} from "../../protocol/agents.ts";
import {
  getShownInitiative,
  initiativeUrl,
  onShownInitiativeChange,
} from "../shown-initiative.ts";
import { openSocket } from "../socket.ts";

/** Until the first message arrives. */
const LOADING: AgentsState = {
  ...EMPTY_CONTROLLER_STATE,
  connected: true,
  roles: [],
  roleAccess: {},
  permissionCatalog: null,
  settings: {},
  personal: {},
  skills: [],
  extensions: [],
  outdated: false,
  groups: [],
  usage: NO_USAGE,
  dayLimit: null,
};

export function agentsSocketUrl(path: string): string {
  const url = new URL(initiativeUrl(`/agents/${path}`), window.location.href);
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
  if (!getShownInitiative()) return;
  socket = openSocket(initiativeUrl("/agents/state"), (data) =>
    show(JSON.parse(data) as AgentsState),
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

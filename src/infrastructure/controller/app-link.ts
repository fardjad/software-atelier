/** The connection of a controller to the web app. It connects again after the web app restarts. */
import { REFUSED } from "../protocol/hub-codes.ts";
import { createPeer, DisconnectedError, type Peer } from "../shared/peer.ts";

const FIRST_RETRY_MS = 250;
const MAX_RETRY_MS = 3000;

export interface AppLink {
  readonly connected: () => boolean;
  /** Fails with a `DisconnectedError` if the web app is away. */
  readonly call: (name: string, input?: unknown) => Promise<unknown>;
  /** Does nothing if the web app is away. */
  readonly tell: (name: string, data?: unknown) => void;
  readonly close: () => void;
}

export function linkToApp(options: {
  readonly url: string;
  readonly initiativeId: string;
  readonly controllerId: string;
  readonly code?: string;
  readonly hear: (name: string, data: unknown) => void;
  readonly onConnection: (connected: boolean) => void;
  /** The web app does not want this controller, and asking again does not help. */
  readonly onRefused: (reason: string) => void;
}): AppLink {
  const url = new URL(
    `/api/initiatives/${encodeURIComponent(options.initiativeId)}/controller`,
    options.url,
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("controller", options.controllerId);
  if (options.code) url.searchParams.set("code", options.code);
  let peer: Peer | undefined;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = FIRST_RETRY_MS;
  let closed = false;

  const connect = () => {
    const ws = new WebSocket(url);
    socket = ws;
    const own = createPeer({
      send: (message) => ws.send(JSON.stringify(message)),
      hear: (name, data) => {
        // The first message means that this controller was accepted.
        if (peer !== own) {
          peer = own;
          delay = FIRST_RETRY_MS;
          options.onConnection(true);
        }
        options.hear(name, data);
      },
    });
    ws.onmessage = (event) => own.receive(String(event.data));
    ws.onclose = (event) => {
      own.close();
      const before = peer === own;
      if (before) peer = undefined;
      if (closed) return;
      if (event.code === REFUSED) {
        closed = true;
        options.onRefused(event.reason);
        return;
      }
      if (before) options.onConnection(false);
      retry = setTimeout(connect, delay);
      delay = Math.min(delay * 2, MAX_RETRY_MS);
    };
  };
  connect();

  return {
    connected: () => peer !== undefined,
    call: (name, input) =>
      peer?.call(name, input) ?? Promise.reject(new DisconnectedError()),
    tell: (name, data) => peer?.tell(name, data),
    close: () => {
      closed = true;
      clearTimeout(retry);
      socket?.close();
    },
  };
}

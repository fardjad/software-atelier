/** The connection of a controller to the server. It connects again after the server restarts. */
import { keyMessage, PLACE_KEPT, REFUSED } from "../protocol/hub-codes.ts";
import { getErrorMessage } from "../shared/errors.ts";
import { createPeer, DisconnectedError, type Peer } from "../shared/peer.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";
import type { ControllerConnection } from "./controller-key.ts";

const FIRST_RETRY_MS = 250;
const MAX_RETRY_MS = 3000;

export interface AppLink {
  readonly connected: () => boolean;
  /** Fails with a `DisconnectedError` if the server is away. */
  readonly call: (name: string, input?: unknown) => Promise<unknown>;
  /** Waits for the server if it is away, so only for a question that can be asked twice. */
  readonly callWhenBack: (name: string, input?: unknown) => Promise<unknown>;
  /** Does nothing if the server is away. */
  readonly tell: (name: string, data?: unknown) => void;
  readonly close: () => void;
}

export function linkToApp(options: {
  /** Asked before each connection. Null while the server is away. */
  readonly find: () => Promise<ControllerConnection | null>;
  readonly initiativeId: string;
  readonly controllerId: string;
  readonly code?: string;
  readonly hear: (name: string, data: unknown) => void;
  readonly onConnection: (connected: boolean, url: string) => void;
  /** Another controller was there until now. This one tries again until it is clear that it left. */
  readonly onPlaceKept?: () => void;
  /** The server does not want this controller, and asking again does not help. */
  readonly onRefused: (reason: string) => void;
  readonly timers?: Timers;
}): AppLink {
  const { timers = TIMERS } = options;
  let peer: Peer | undefined;
  let socket: WebSocket | undefined;
  let stopRetry = () => {};
  let delay = FIRST_RETRY_MS;
  let closed = false;

  const later = () => {
    stopRetry = timers.after(delay, () => void connect());
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  };
  const connect = async () => {
    let found: ControllerConnection | null;
    try {
      found = await options.find();
    } catch (error) {
      if (closed) return;
      closed = true;
      options.onRefused(getErrorMessage(error));
      return;
    }
    if (closed) return;
    if (!found) return later();
    const { url: address, key } = found;
    const url = new URL(
      `/api/initiatives/${encodeURIComponent(options.initiativeId)}/controller`,
      address,
    );
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("controller", options.controllerId);
    if (options.code) url.searchParams.set("code", options.code);
    const ws = new WebSocket(url);
    socket = ws;
    const own = createPeer({
      send: (message) => ws.send(JSON.stringify(message)),
      hear: (name, data) => {
        // The first message means that this controller was accepted.
        if (peer !== own) {
          peer = own;
          delay = FIRST_RETRY_MS;
          options.onConnection(true, address);
        }
        options.hear(name, data);
      },
    });
    ws.onopen = () => {
      if (key) ws.send(keyMessage(key));
    };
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
      if (event.code === PLACE_KEPT) options.onPlaceKept?.();
      if (before) options.onConnection(false, address);
      later();
    };
  };
  void connect();
  const call: AppLink["call"] = (name, input) =>
    peer?.call(name, input) ?? Promise.reject(new DisconnectedError());

  return {
    connected: () => peer !== undefined,
    call,
    callWhenBack: async (name, input) => {
      for (;;) {
        try {
          return await call(name, input);
        } catch (error) {
          if (closed || !(error instanceof DisconnectedError)) throw error;
        }
        await timers.sleep(FIRST_RETRY_MS);
      }
    },
    tell: (name, data) => peer?.tell(name, data),
    close: () => {
      closed = true;
      stopRetry();
      socket?.close();
    },
  };
}

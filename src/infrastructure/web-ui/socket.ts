import { KEY_REFUSED, NOT_ALLOWED, NOT_THERE } from "../protocol/hub-codes.ts";
import { connect, signedOut } from "./access/session.ts";

const RETRY_MS = 1000;
/** Trying again helps only after somebody gave more permissions, or brought something back. */
const RETRY_LATER_MS = 30_000;

/** When to connect again after a connection closed. Null if the key does not work any more. */
export function retryAfter(code: number): number | null {
  if (code === KEY_REFUSED) {
    signedOut();
    return null;
  }
  return code === NOT_ALLOWED || code === NOT_THERE ? RETRY_LATER_MS : RETRY_MS;
}

/** A WebSocket to this server that connects again until it is closed. */
export function openSocket(
  path: string,
  onMessage: (data: string) => void,
): { readonly send: (data: string) => void; readonly close: () => void } {
  const url = new URL(path, window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let socket: WebSocket;
  const open = () => {
    const ws = connect(url);
    socket = ws;
    ws.onmessage = (event) => {
      if (!closed) onMessage(String(event.data));
    };
    ws.onclose = ({ code }) => {
      if (closed) return;
      const wait = retryAfter(code);
      if (wait !== null) retry = setTimeout(open, wait);
    };
  };
  open();
  return {
    send: (data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    },
    close: () => {
      closed = true;
      clearTimeout(retry);
      socket.close();
    },
  };
}

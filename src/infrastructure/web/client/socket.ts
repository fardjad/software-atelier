const RETRY_MS = 1000;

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
  const connect = () => {
    const ws = new WebSocket(url);
    socket = ws;
    ws.onmessage = (event) => {
      if (!closed) onMessage(String(event.data));
    };
    ws.onclose = () => {
      if (!closed) retry = setTimeout(connect, RETRY_MS);
    };
  };
  connect();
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

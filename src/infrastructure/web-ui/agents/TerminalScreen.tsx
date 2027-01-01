import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import type { ConsoleMessage } from "../../protocol/agents.ts";
import { NOT_THERE } from "../../protocol/hub-codes.ts";
import { connect as connectWithKey } from "../access/session.ts";
import { retryAfter } from "../socket.ts";
import { findAddresses } from "./addresses.ts";
import { agentsSocketUrl } from "./source.ts";

const RETRY_MS = 200;

/** What Pi reads as Shift+Enter. A terminal sends the same as for Enter otherwise. */
const NEW_LINE = "\n";

/** One character for each column, so that a position in the text is one on the screen. */
function readRow(term: Terminal, y: number): string | undefined {
  const line = term.buffer.active.getLine(y);
  if (!line) return undefined;
  let row = "";
  for (let x = 0; x < term.cols; x++) {
    const text = line.getCell(x)?.getChars() ?? "";
    // An empty cell is a space. A wide character takes the next cell too, which is never in an address.
    row += text.length > 1 ? " " : text || " ";
  }
  return row;
}

function copyText(encoded: string): void {
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  void navigator.clipboard.writeText(new TextDecoder().decode(bytes));
}

/** The interface of the agent itself. It runs in the process of the instance, and this shows it. */
export function TerminalScreen({
  instanceId,
}: {
  readonly instanceId: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [connected, setConnected] = useState(true);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const style = getComputedStyle(element);
    // Selecting the text of a link also ends with a click on it.
    let pressed = { x: 0, y: 0 };
    const rememberPress = (event: MouseEvent) => {
      pressed = { x: event.clientX, y: event.clientY };
    };
    const openLink = (event: MouseEvent, address: string) => {
      const moved = Math.hypot(
        event.clientX - pressed.x,
        event.clientY - pressed.y,
      );
      if (event.button !== 0 || moved > 4) return;
      if (!/^https?:$/.test(URL.parse(address)?.protocol ?? "")) return;
      window.open(address, "_blank", "noopener,noreferrer");
    };
    // The text of a link can say something else than where it goes.
    const showAddress = (_event: MouseEvent, address: string) => {
      element.title = address;
    };
    const hideAddress = () => {
      element.title = "";
    };
    const term = new Terminal({
      linkHandler: {
        activate: openLink,
        hover: showAddress,
        leave: hideAddress,
      },
      fontFamily: style.fontFamily,
      fontSize: 13,
      lineHeight: 1.25,
      theme: { background: style.backgroundColor, foreground: style.color },
      scrollback: 10_000,
      screenReaderMode: true,
      minimumContrastRatio: 4.5,
      // Pi draws its own cursor.
      cursorInactiveStyle: "none",
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // Addresses that are only text, such as in the output of a command.
    term.registerLinkProvider({
      provideLinks: (y, callback) => {
        const parts = findAddresses((n) => readRow(term, n), y - 1, term.cols);
        callback(
          parts.map(({ address, from, to }) => ({
            text: address,
            range: { start: { x: from + 1, y }, end: { x: to, y } },
            activate: openLink,
            hover: showAddress,
            leave: hideAddress,
          })),
        );
      },
    });
    term.open(element);

    let ws: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const send = (message: ConsoleMessage) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };
    const sendSize = () =>
      send({ type: "size", cols: term.cols, rows: term.rows });

    const connect = () => {
      const next = connectWithKey(
        agentsSocketUrl(`console/${encodeURIComponent(instanceId)}`),
      );
      ws = next;
      next.onopen = () => {
        setConnected(true);
        fit.fit();
        sendSize();
      };
      next.onmessage = (event) => term.write(event.data);
      next.onclose = ({ code }) => {
        if (closed) return;
        setConnected(false);
        const wait = retryAfter(code);
        // An instance that starts again has its console back soon.
        if (wait !== null) {
          retry = setTimeout(connect, code === NOT_THERE ? RETRY_MS : wait);
        }
      };
    };
    connect();

    term.onData((data) => send({ type: "input", data }));
    term.onResize(sendSize);
    // Pi copies with this sequence. Nothing is copied unless the person uses this console.
    term.parser.registerOscHandler(52, (data) => {
      const encoded = data.slice(data.indexOf(";") + 1);
      if (encoded !== "?" && element.contains(document.activeElement)) {
        copyText(encoded);
      }
      return true;
    });
    term.attachCustomKeyEventHandler((event) => {
      const ctrl = event.ctrlKey && !event.altKey && !event.metaKey;
      if (event.key === "Enter" && event.shiftKey && !event.isComposing) {
        if (event.type === "keydown") send({ type: "input", data: NEW_LINE });
        event.preventDefault();
        return false;
      }
      // Copies the selection, as in any other text on the page.
      if (ctrl && event.key === "c" && term.hasSelection()) return false;
      // Lets the browser paste. It has the text, and the server may not.
      if (ctrl && event.key === "v") return false;
      return true;
    });
    // Pi would paste the clipboard of the server. This leaves the menu of the browser.
    const keepRightClick = (event: MouseEvent) => {
      if (event.button === 2) event.stopPropagation();
    };
    element.addEventListener("mousedown", rememberPress, true);
    element.addEventListener("mousedown", keepRightClick, true);
    element.addEventListener("mouseup", keepRightClick, true);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);
    term.focus();
    return () => {
      closed = true;
      clearTimeout(retry);
      observer.disconnect();
      element.removeEventListener("mousedown", rememberPress, true);
      element.removeEventListener("mousedown", keepRightClick, true);
      element.removeEventListener("mouseup", keepRightClick, true);
      ws?.close();
      term.dispose();
    };
  }, [instanceId]);

  return (
    <div className="relative min-h-0 flex-1 p-2">
      <div
        ref={host}
        className="h-full overflow-hidden"
        style={{
          backgroundColor: "var(--bg-page)",
          color: "var(--text-default)",
        }}
        data-atelier-component="agent-terminal"
      />
      {!connected && (
        <p
          role="status"
          className="absolute inset-x-0 bottom-0 px-3 py-1 text-xs"
          style={{
            backgroundColor: "var(--warn-subtle)",
            color: "var(--warn-text)",
          }}
        >
          The connection to this console is lost. Trying again…
        </p>
      )}
    </div>
  );
}

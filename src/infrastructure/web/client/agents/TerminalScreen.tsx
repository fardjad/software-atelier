import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState } from "react";
import type { ConsoleMessage } from "../../../agents/model.ts";
import { agentsSocketUrl } from "./source.ts";

const RETRY_MS = 200;

/** What Pi reads as Shift+Enter. A terminal sends the same as for Enter otherwise. */
const NEW_LINE = "\n";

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
    const term = new Terminal({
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
      const next = new WebSocket(
        agentsSocketUrl(`console/${encodeURIComponent(instanceId)}`),
      );
      ws = next;
      next.onopen = () => {
        setConnected(true);
        fit.fit();
        sendSize();
      };
      next.onmessage = (event) => term.write(event.data);
      next.onclose = () => {
        if (closed) return;
        setConnected(false);
        retry = setTimeout(connect, RETRY_MS);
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
    element.addEventListener("mousedown", keepRightClick, true);
    element.addEventListener("mouseup", keepRightClick, true);
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(element);
    term.focus();
    return () => {
      closed = true;
      clearTimeout(retry);
      observer.disconnect();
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

/** The terminal that Pi draws into. It is in a browser, and often nobody looks at it. */
import type { Terminal } from "@earendil-works/pi-tui";
import type { ToInstance } from "../../protocol/controller.ts";

const COLLECT_MS = 8;

/** Asks a terminal what it is, which Pi adds to its question for the colors. */
const WHAT_ARE_YOU = "\x1b[c";
const A_TERMINAL = "\x1b[?1;2c";

export function createBrowserTerminal(draw: (text: string) => void): {
  readonly terminal: Terminal;
  /** Handles what happens in the browser. `redraw` has to draw everything again. */
  readonly handle: (event: ToInstance["console"], redraw: () => void) => void;
} {
  let size = { cols: 100, rows: 30 };
  let visible = false;
  let pending = "";
  let onInput = (_data: string) => {};
  let onResize = () => {};
  /** The modes of the terminal that Pi turned on, such as the full screen and the mouse. */
  const modes = new Set<string>();

  const write = (data: string) => {
    if (data.endsWith(WHAT_ARE_YOU)) {
      // The console has its own colors, so there are none to report. Without an answer, Pi waits.
      queueMicrotask(() => onInput(A_TERMINAL));
      return;
    }
    for (const part of data.split("\x1b[?").slice(1)) {
      const mode = String(Number.parseInt(part, 10));
      if (part.startsWith(`${mode}h`)) modes.add(mode);
      else if (part.startsWith(`${mode}l`)) modes.delete(mode);
    }
    if (!visible) return;
    if (!pending) {
      setTimeout(() => {
        draw(pending);
        pending = "";
      }, COLLECT_MS);
    }
    pending += data;
  };

  return {
    terminal: {
      start: (input, resize) => {
        onInput = input;
        onResize = resize;
      },
      stop: () => {},
      drainInput: async () => {},
      write,
      get columns() {
        return size.cols;
      },
      get rows() {
        return size.rows;
      },
      get kittyProtocolActive() {
        return false;
      },
      moveBy: (n) => {
        if (n !== 0) write(n > 0 ? `\x1b[${n}B` : `\x1b[${-n}A`);
      },
      hideCursor: () => write("\x1b[?25l"),
      showCursor: () => write("\x1b[?25h"),
      clearLine: () => write("\x1b[K"),
      clearFromCursor: () => write("\x1b[J"),
      clearScreen: () => write("\x1b[2J\x1b[H"),
      setTitle: () => {},
      setProgress: () => {},
      setProgramStatus: () => {},
    },
    handle: (event, redraw) => {
      switch (event.type) {
        case "show":
          visible = true;
          size = { cols: event.cols, rows: event.rows };
          // Pi turned them on before this terminal was there. Without them, it cannot scroll.
          write([...modes].map((mode) => `\x1b[?${mode}h`).join(""));
          write("\x1b[2J\x1b[H\x1b[3J");
          redraw();
          return;
        case "resize":
          size = { cols: event.cols, rows: event.rows };
          onResize();
          return;
        case "hide":
          visible = false;
          return;
        case "input":
          onInput(event.data);
      }
    },
  };
}

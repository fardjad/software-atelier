import { expect, test } from "bun:test";
import { TuiMainScreen } from "@earendil-works/pi-tui";
import { createBrowserTerminal } from "./browser-terminal.ts";

test("Pi does not wait for the colors of the terminal", async () => {
  const { terminal } = createBrowserTerminal(() => {});
  const tui = new TuiMainScreen(terminal);
  tui.start();
  try {
    const minute = 60_000;
    expect(await tui.queryTerminalColors({ timeoutMs: minute })).toMatchObject({
      palette: undefined,
    });
  } finally {
    tui.stop();
  }
});

/** The process of one instance, which the controller starts. */
import { createTransport } from "../../adapters/mcp/transport.ts";
import { DISK } from "../../adapters/persistence/disk.ts";
import { systemName } from "../../adapters/system-name.ts";
import { TASK_VARIABLE } from "../../protocol/commands.ts";
import {
  MARK_VARIABLE,
  ownCommands,
  serverMark,
} from "../../shared/commands.ts";
import { TIMERS } from "../../shared/timers.ts";
import { runInstance } from "./run-instance.ts";

const mark = process.env[MARK_VARIABLE] ?? "";
const commands = ownCommands(mark);

// The controller is gone. Pi has to stop first, because it could start another command.
process.on("disconnect", async () => {
  setTimeout(() => process.exit(1), 3_000);
  void commands.end();
  await (await running).stop().catch(() => {});
  await commands.endAll();
  process.exit(1);
});

const running = runInstance({
  send: (message) => process.send?.(message),
  onMessage: (receive) => process.on("message", receive),
  endCommands: commands.end,
  setTasks: (taskIds) => {
    // The commands of the shell inherit it.
    process.env[TASK_VARIABLE] = taskIds.join(",");
  },
  timers: TIMERS,
  disk: DISK,
  system: systemName,
  serverEnvironment: { [MARK_VARIABLE]: serverMark(mark) },
  ...(process.platform === "win32"
    ? {
        createTransport: (entry, cwd, authProvider) =>
          createTransport(entry, {
            cwd,
            env: process.env,
            authProvider,
            hold: commands.holdServer,
          }),
      }
    : {}),
});
await running;

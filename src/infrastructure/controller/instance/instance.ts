/** The process of one instance, which the controller starts. */
import { DISK } from "../../adapters/persistence/disk.ts";
import { TASK_VARIABLE } from "../../protocol/commands.ts";
import {
  endCommands,
  MARK_VARIABLE,
  serverMark,
} from "../../shared/commands.ts";
import { TIMERS } from "../../shared/timers.ts";
import { runInstance } from "./run-instance.ts";

const mark = process.env[MARK_VARIABLE] ?? "";
const endOwnCommands = () => endCommands(mark, [process.pid]);

// The controller is gone. Pi has to stop first, because it could start another command.
process.on("disconnect", async () => {
  setTimeout(() => process.exit(1), 3_000);
  void endOwnCommands();
  await (await running).stop().catch(() => {});
  await Promise.all([endOwnCommands(), endCommands(serverMark(mark), [])]);
  process.exit(1);
});

const running = runInstance({
  send: (message) => process.send?.(message),
  onMessage: (receive) => process.on("message", receive),
  endCommands: endOwnCommands,
  setTasks: (taskIds) => {
    // The commands of the shell inherit it.
    process.env[TASK_VARIABLE] = taskIds.join(",");
  },
  timers: TIMERS,
  disk: DISK,
  serverEnvironment: { [MARK_VARIABLE]: serverMark(mark) },
});
await running;

import { expect, test } from "bun:test";
import { join } from "node:path";
import { WorkspaceLock } from "../../src/infrastructure/adapters/persistence/workspace-lock.ts";
import { newWorkspace } from "../support/workspace.ts";

test("the lock is released when its holder is killed", async () => {
  const path = join(newWorkspace(), "write.lock");
  const holder = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { WorkspaceLock } from "${import.meta.dir}/../../src/infrastructure/adapters/persistence/workspace-lock.ts";
         await new WorkspaceLock(${JSON.stringify(path)}).run(async () => { console.log("held"); await Bun.sleep(60000); });`,
    ],
    { stdout: "pipe" },
  );
  await holder.stdout.getReader().read();
  await expect(
    new WorkspaceLock(path, { timeoutMs: 50 }).run(async () => {}),
  ).rejects.toThrow("Timed out");
  holder.kill("SIGKILL");
  await holder.exited;
  expect(
    await new WorkspaceLock(path, { timeoutMs: 50 }).run(async () => "free"),
  ).toBe("free");
});

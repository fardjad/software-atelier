import { afterEach, expect, test } from "bun:test";
import { testProgram } from "../support/allowed-extensions.ts";
import { closeWebApps, webAppFor } from "../support/web-app.ts";
import { newWorkspace } from "../support/workspace.ts";

afterEach(closeWebApps);

test("the program starts, prints to the two outputs, and ends with a code", async () => {
  const dir = newWorkspace();
  await webAppFor(dir);
  const start = async (...args: readonly string[]) => {
    const child = Bun.spawn(
      [process.execPath, ...testProgram(...args, "--workspace", dir)],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { out, err, code };
  };
  const list = ["initiative", "list", "--format", "json"];
  expect(await start(...list)).toMatchObject({ err: "", code: 0 });
  const failed = await start("page", "get", "nowhere");
  expect([failed.code, failed.out]).toEqual([1, ""]);
  expect(failed.err).toContain("no initiative yet");
});

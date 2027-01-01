import { afterEach, describe, expect, test } from "bun:test";
import {
  cleanUpAgents,
  runProgram,
  setUpAgents as setUp,
} from "../support/agent-harness.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

describe("controller", () => {
  test("the command stops with Ctrl+C, and leaves nothing that keeps tasks away from others", async () => {
    const { user, watch, dir, initiativeId } = await setUp();
    const tab = await watch();
    const { child } = runProgram([
      ...["controller", "--initiative", initiativeId, "--workspace", dir],
    ]);
    await until("connected", () => tab.state().connected);
    child.kill("SIGINT");
    expect(await child.exited).toBe(0);
    await until("gone", () => !tab.state().connected);
    expect(await user.manageInstances.getActiveAgents()).toEqual({});
  });
});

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
    const places = async () =>
      Object.keys(await user.manageInstances.getActiveAgents()).length;
    await until("it takes its place", places);
    child.kill("SIGINT");
    expect(await child.exited).toBe(0);
    await until("gone", () => !tab.state().connected);
    await until("its place is free", async () => (await places()) === 0);
  });
});

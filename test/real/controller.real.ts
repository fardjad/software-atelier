import { afterEach, describe, expect, test } from "bun:test";
import { BUN_OPTIONS } from "../../src/infrastructure/controller/bun-options.ts";
import {
  cleanUpAgents,
  cleanups,
  setUpAgents as setUp,
} from "../support/agent-harness.ts";
import { testProgram } from "../support/allowed-extensions.ts";
import { canBeStopped, stopProgram } from "../support/stop-program.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

describe("controller", () => {
  test("the command stops with Ctrl+C, and leaves nothing that keeps tasks away from others", async () => {
    const { user, watch, dir, initiativeId } = await setUp();
    const tab = await watch();
    const child = Bun.spawn(
      [
        ...[process.execPath, ...BUN_OPTIONS],
        ...testProgram("controller", `--initiative=${initiativeId}`),
        `--workspace=${dir}`,
      ],
      canBeStopped(),
    );
    cleanups.push(async () => child.kill("SIGKILL"));
    await until("connected", () => tab.state().connected);
    const places = async () =>
      Object.keys(await user.manageInstances.getActiveAgents()).length;
    await until("it takes its place", places);
    await stopProgram(child);
    expect(await child.exited).toBe(0);
    await until("gone", () => !tab.state().connected);
    await until("its place is free", async () => (await places()) === 0);
  });
});

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { setTime } from "../../../test/support/clock.ts";
import { memoryDisk } from "../../../test/support/memory-disk.ts";
import { createUsageLog } from "./usage-log.ts";

const entry = (at: Date, cost: number | null = 1) => ({
  at: at.toISOString(),
  roleId: "hyperagentic.editor",
  instanceId: "editor-1",
  model: "a/model",
  input: 10,
  cached: 5,
  cacheWrite: 0,
  output: 1,
  cost,
});

describe("what agents used", () => {
  test("a new day starts at zero, and the total stays", async () => {
    const disk = memoryDisk();
    const dir = "/project/.atelier";
    const today = new Date(2026, 5, 1, 23, 59);
    setTime(today);
    const log = createUsageLog(dir, disk);
    await Promise.all([
      log.add("a", entry(today)),
      log.add("a", entry(today, null)),
      log.allow("a", 3),
    ]);
    expect(await log.read("a")).toMatchObject({ today: 1, allowedToday: 3 });
    expect((await log.read("b")).total.requests).toBe(0);

    setTime(new Date(2026, 5, 2, 0, 1));
    const next = { today: 0, allowedToday: 0 };
    expect(await log.read("a")).toMatchObject(next);
    // The computer stopped in the middle of a line.
    const folder = join(dir, ".local", "agents", "usage");
    const [file = ""] = (await disk.list(folder)).filter((f) => f[0] === "a");
    await disk.append(join(folder, file), '{"at":"2026');
    const later = createUsageLog(dir, disk);
    expect(await later.read("a")).toMatchObject({
      ...next,
      total: { cost: 1, unknown: 1, requests: 2 },
    });
    await later.add("a", entry(new Date()));
    expect((await createUsageLog(dir, disk).read("a")).total.requests).toBe(3);
  });
});

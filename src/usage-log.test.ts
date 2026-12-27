import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { appendFile, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createUsageLog } from "./infrastructure/agents/usage-log.ts";

const dirs: string[] = [];
afterEach(async () => {
  setSystemTime();
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true });
});

const entry = (at: Date, cost: number | null = 1) => ({
  at: at.toISOString(),
  agentId: "editor",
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
    const dir = await mkdtemp(join(tmpdir(), "atelier-usage-"));
    dirs.push(dir);
    const today = new Date(2026, 5, 1, 23, 59);
    setSystemTime(today);
    const log = createUsageLog(dir);
    await Promise.all([
      log.add("a", entry(today)),
      log.add("a", entry(today, null)),
      log.allow("a", 3),
    ]);
    expect(await log.read("a")).toMatchObject({ today: 1, allowedToday: 3 });
    expect((await log.read("b")).total.requests).toBe(0);

    setSystemTime(new Date(2026, 5, 2, 0, 1));
    const next = { today: 0, allowedToday: 0 };
    expect(await log.read("a")).toMatchObject(next);
    // The computer stopped in the middle of a line.
    const folder = join(dir, ".local", "agents", "usage");
    const [file = ""] = (await readdir(folder)).filter((f) => f[0] === "a");
    await appendFile(join(folder, file), '{"at":"2026');
    const later = createUsageLog(dir);
    expect(await later.read("a")).toMatchObject({
      ...next,
      total: { cost: 1, unknown: 1, requests: 2 },
    });
    await later.add("a", entry(new Date()));
    expect((await createUsageLog(dir).read("a")).total.requests).toBe(3);
  });
});

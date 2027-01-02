/** What only Pi and its programs on a real disk can show about large outputs. The model is simulated. */
import { afterEach, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { dirname } from "node:path";
import { cleanUpAgents } from "../support/agent-harness.ts";
import { bash, lines, runCalls } from "../support/agent-outputs.ts";
import { testDisk } from "../support/memory-disk.ts";
import type { ToolCall } from "../support/model-service.ts";
import { until } from "../support/turns.ts";

afterEach(cleanUpAgents);

test("what Pi cut and saved itself moves into the workspace, where only the user can read it", async () => {
  const run_ = await runCalls(
    [
      bash("fails 3000"),
      bash("waits 3000", 0.1),
      {
        tool: "codemode",
        input: {
          code: `text(Array.from({ length: 9000 }, (_, i) => "row " + (i + 1)).join("\\n"))`,
        },
      },
    ],
    { mcp: true },
  );
  const [failed, stopped, script] = run_.results as [string, string, string];
  for (const cut of [failed, stopped]) {
    expect(cut).toContain("(3,000 lines, 13.6 KB)");
    expect(cut).toContain("[Lines 1-50]\n1\n2\n");
    expect(cut).toContain("[Lines 2951-3000]\n2951\n");
    expect(cut).not.toContain("[Showing");
    expect(await testDisk.read(run_.fullText(cut))).toBe(lines(3000, String));
  }
  expect(failed).toEndWith("Command exited with code 3");
  expect(stopped).toEndWith("Command timed out after 0.1 seconds");
  expect(script).toStartWith("Script completed\nWall time ");
  expect(script).toContain("[Lines 8951-9000]");
  expect(await testDisk.read(run_.fullText(script))).toContain("row 4500\n");

  for (const cut of run_.results) {
    const path = run_.fullText(cut);
    expect(path).toStartWith(run_.dir);
    // Windows has no modes. Files of an account are closed to others through its folder there.
    if (process.platform === "win32") continue;
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
  }
  await run_.finish();
  await until("the files are gone", () => run_.saved().length === 0);
}, 60_000);

test("searches are cut without lines of .env files, also those that Pi stopped", async () => {
  const grep = (input: object): ToolCall => ({
    tool: "grep",
    input: { pattern: "needle", ...input },
  });
  const found = lines(400, (n) => `needle ${n}`);
  const run_ = await runCalls(
    [
      grep({ path: "few" }),
      grep({ limit: 1000 }),
      grep({ limit: 380 }),
      { tool: "find", input: { pattern: "*.log", path: "many" } },
      { tool: "ls", input: { path: "many" } },
    ],
    {
      settings: { shell: false },
      files: {
        ".ignore": ".atelier/\n",
        "few/a.txt": lines(3, (n) => `needle ${n}`),
        "src/found.txt": found,
        "src/.env": "SECRET=needle-in-env\n",
        ...Object.fromEntries(
          Array.from({ length: 400 }, (_, i) => [`many/${i}.log`, ""]),
        ),
      },
    },
  );
  const [few, all, stopped, names, listed] = run_.results as [
    string,
    string,
    string,
    string,
    string,
  ];
  expect(few).not.toContain("too long");
  expect(all).toContain("This output is too long (403 lines, ");
  expect(all).toContain("src/found.txt:1: needle 1\n");
  expect(all).not.toContain("too long (more than");
  // Pi stopped after 380 matches in no fixed order, so the one in the .env file can be among them.
  expect(stopped).toMatch(
    /This output is too long \(more than (379|380) lines, /,
  );
  expect(stopped).toContain("Atelier does not have the rest. Search for less");
  for (const result of [all, stopped]) {
    expect(result).not.toContain("needle-in-env");
    const text = await testDisk.read(run_.fullText(result));
    expect(text).toContain("needle 300\n");
    expect(text).not.toContain("needle-in-env");
    expect(text).not.toContain("limit reached");
  }
  for (const result of [names, listed]) {
    expect(result).toContain("This output is too long (400 lines, ");
  }
  await run_.finish();
  await until("the files are gone", () => run_.saved().length === 0);
}, 60_000);

/** What Pi, Git, and this system say if a program is missing. Other tests play all of it. */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createBashToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  type ExtensionAPI,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { systemName } from "../../src/infrastructure/adapters/system-name.ts";
import { filesChangedSince } from "../../src/infrastructure/controller/changed-files.ts";
import { explainMissingTools } from "../../src/infrastructure/controller/instance/missing-tools.ts";
import { createToolSearch } from "../../src/infrastructure/controller/tool-search.ts";

/** Runs it as if nothing was installed. */
async function withNothing<T>(run: () => Promise<T>): Promise<T> {
  const names = ["PATH", "ProgramFiles", "ProgramFiles(x86)"];
  const before = names.map((name) => [name, process.env[name]] as const);
  const home = await mkdtemp(join(tmpdir(), "atelier-nothing-"));
  const added = { PI_OFFLINE: "1", PI_CODING_AGENT_DIR: home };
  const were = Object.keys(added).map((n) => [n, process.env[n]] as const);
  for (const name of names) process.env[name] = home;
  Object.assign(process.env, added);
  try {
    return await run();
  } finally {
    for (const [name, value] of [...before, ...were]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(home, { recursive: true, force: true });
  }
}

type OnResult = (event: {
  isError: boolean;
  content: { type: "text"; text: string }[];
}) => { content: { text: string }[] } | undefined;

test("an agent reads what is missing instead of the text of Pi", async () => {
  let onResult: OnResult | undefined;
  explainMissingTools(() => "a test")({
    on: (_name: string, handler: OnResult) => {
      onResult = handler;
    },
  } as unknown as ExtensionAPI);
  const cwd = tmpdir();
  const sessionManager = SessionManager.inMemory();
  const ctx = { cwd, sessionManager } as never;
  const input = { pattern: "x", command: "true" };
  const tools = [
    createGrepToolDefinition(cwd),
    createFindToolDefinition(cwd),
    // Other systems always have a shell in `/bin`.
    ...(process.platform === "win32" ? [createBashToolDefinition(cwd)] : []),
  ];
  const texts = await withNothing(() =>
    Promise.all(
      tools.map(async (tool) => {
        const text = await tool
          .execute("call", input as never, undefined, undefined, ctx)
          .then(
            () => "It worked",
            (error: Error) => error.message,
          );
        const content = [{ type: "text" as const, text }];
        return onResult?.({ isError: true, content })?.content[0]?.text ?? text;
      }),
    ),
  );
  expect(texts[0]).toStartWith("ripgrep is missing, so you cannot search");
  expect(texts[1]).toStartWith("fd is missing, so you cannot search files.");
  if (tools.length > 2) expect(texts[2]).toContain("so you cannot run");
});

test("no Git means that nobody knows which files changed", async () => {
  expect(await withNothing(() => filesChangedSince(tmpdir(), 0))).toEqual([]);
});

test("the search works on this system, and knows its name", async () => {
  // Every machine that runs these tests has a shell.
  expect(await createToolSearch().missing()).not.toContain("shell");
  expect(systemName()).toMatch(
    /^(Windows \S+.* \(10\.|macOS \d|Linux, \S).* on (x64|arm64)$/,
  );
});

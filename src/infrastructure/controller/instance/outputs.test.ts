/** What a real Pi rarely does. The rest is in `agent-outputs.test.ts`. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { memoryDisk } from "../../../../test/support/memory-disk.ts";
import type { RoleSettings } from "../../../model/index.ts";
import type { Kept } from "../../protocol/controller.ts";
import { outputLimits } from "./excerpt.ts";
import { createShortOutputs } from "./outputs.ts";

const disk = memoryDisk();
const folder = "/outputs";
await disk.makeFolder(folder);

const many = Array.from({ length: 500 }, (_, i) => `row ${i + 1}`).join("\n");

/** Runs the hook on one result, as Pi does. */
async function shorten(
  event: {
    readonly toolName?: string;
    readonly text: string;
    readonly details?: unknown;
    readonly structuredContent?: unknown;
    readonly isError?: boolean;
    readonly parentToolCallId?: string;
  },
  kept: Kept = { helper: "researcher", dir: folder },
  settings: Partial<RoleSettings> = {},
) {
  const handlers: Record<string, (event: unknown, ctx: unknown) => unknown> =
    {};
  createShortOutputs({
    disk,
    keep: async () => kept,
    skillDirs: () => [],
    limits: () => outputLimits(settings),
  })({
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
      handlers[name] = handler;
    },
  } as unknown as ExtensionAPI);
  const { text, toolName = "bash", ...rest } = event;
  const result = (await handlers.tool_result?.(
    {
      toolName,
      toolCallId: "call",
      input: {},
      content: [{ type: "text", text }],
      isError: false,
      ...rest,
    },
    { cwd: folder },
  )) as { readonly content: readonly { text: string }[] } | undefined;
  return result?.content[0]?.text;
}

const piCut = (path: string) =>
  `${many}\n\n[Showing lines 4501-5000 of 5000. Full output: ${path}]`;

test("a path in text is neither shown nor moved", async () => {
  const other = join(folder, "other.log");
  await disk.write(other, "not of this command");
  const note = await shorten({
    text: `${piCut(other)}\n\nCommand timed out after 5 seconds`,
    details: {},
    isError: true,
  });
  expect(note).toContain("(5,000 lines)");
  expect(note).toContain("[Lines 4501-4550]\nrow 1\n");
  expect(note).toContain("[Lines 4951-5000]\n");
  expect(note).toContain("Atelier has no verified copy of what Pi left out");
  expect(note).toContain("Its line 1 is line 4501 here.");
  expect(note).not.toContain(other);
  expect(note).toEndWith("Command timed out after 5 seconds");
  expect(disk.kind(other)).toBe("file");
});

test("a note says that the full text could not be saved", async () => {
  const gone = { dir: join(folder, "missing") };
  for (const kept of [{}, gone]) {
    const note = await shorten({ text: many }, kept);
    expect(note).toContain("(500 lines, 3.8 KB)");
    expect(note).toContain("The full text could not be saved");
    expect(note).not.toContain("search in this file");
    expect(note).not.toContain("send the researcher");
  }

  // Pi could not save it either, and still returns the end.
  const note = await shorten(
    {
      text: `${many}\n\n[Showing lines 4501-5000 of 5000. Could not save the full output: full disk]`,
      details: {
        truncation: {
          truncated: true,
          content: many,
          totalLines: 5000,
          totalBytes: 48_000,
          outputLines: 500,
        },
        fullOutputError: "full disk",
      },
      structuredContent: { exit_code: 0 },
    },
    {},
  );
  expect(note).toContain("(5,000 lines, 46.9 KB)");
  expect(note).toContain("[Lines 4501-4550]");
  expect(note).toContain("The full text could not be saved");

  // The file of Pi stays where it is if it cannot be moved.
  const file = join(folder, "pi.log");
  await disk.write(file, many);
  const unmoved = await shorten(
    {
      text: piCut(file),
      details: {
        truncation: { truncated: true, content: many },
        fullOutputPath: file,
      },
    },
    gone,
  );
  expect(unmoved).toContain("The full text could not be saved");
  expect(disk.kind(file)).toBe("file");
});

test("what Pi cut is counted and shown from the file that Pi saved", async () => {
  const file = join(folder, "whole.log");
  const whole = Array.from({ length: 3000 }, (_, i) => `row ${i + 1}`);
  await disk.write(file, `${whole.join("\n")}\n`);
  const content = whole.slice(-500).join("\n");
  const note = await shorten({
    text: `${content}\n\n[Showing lines 2501-3000 of 3000. Full output: ${file}]\n\nCommand exited with code 3`,
    details: {
      truncation: { truncated: true, content },
      fullOutputPath: file,
    },
    isError: true,
  });
  expect(note).toContain("(3,000 lines, ");
  expect(note).toContain("[Lines 1-50]\nrow 1\nrow 2\n");
  expect(note).toContain("[Lines 2951-3000]\nrow 2951\n");
  expect(note).not.toContain("[Showing");
  expect(note).not.toContain(file);
  expect(note).toEndWith("Command exited with code 3");
});

test("leaves alone what is short, not an output, or for a script", async () => {
  for (const event of [
    { text: "row\n".repeat(350) },
    { toolName: "atelier_read", text: many },
    { toolName: "mcp__wiki__search", text: many },
    { toolName: "edit", text: many },
    { text: many, parentToolCallId: "script" },
    // Another tool made short what Pi had cut.
    {
      text: "2 failed\n[full output: rtk recall 36365b69]",
      details: {
        truncation: { truncated: true, content: many },
        fullOutputPath: "/tmp/none",
      },
    },
    { toolName: "grep", text: "a.txt:1: needle\n\n[1 matches limit reached]" },
  ]) {
    expect(await shorten(event)).toBeUndefined();
  }
});

test("the settings change the limits, and turn them off", async () => {
  const cut = (settings: Partial<RoleSettings>, text = many) =>
    shorten({ text }, undefined, settings);
  // 500 lines and 3.8 KB
  expect(await cut({ outputLines: 500 })).toBeUndefined();
  expect(await cut({ outputLines: 0 })).toBeUndefined();
  expect(await cut({ outputLines: 0, outputKb: 3 })).toContain("[Lines 1-");
  expect(await cut({ outputLines: 499, outputShownLines: 2 })).toContain(
    "[Lines 1-2]\nrow 1\nrow 2\n",
  );
  // The first and last 50 lines are all of these.
  expect(await cut({ outputLines: 20 }, "row\n".repeat(60))).toBeUndefined();

  // Without a limit for the size, long lines are still not shown without end.
  const wide = `${"w".repeat(2000)}\n`.repeat(400);
  const note = await cut({ outputKb: 0 }, wide);
  expect(note).toContain("[Lines 1-6]");
  expect(note?.length).toBeLessThan(30_000);
  const off = { outputLines: 0, outputKb: 0 };
  expect(await cut(off, wide)).toBeUndefined();
});

test("moves Pi's /tmp spill file into the task folder even for scripts, off/high limits, and researcher", async () => {
  const dir = folder;
  for (const [label, opts] of [
    ["script", { parentToolCallId: "script-1" }],
    ["limits-off", { limits: { outputLines: 0, outputKb: 0 } }],
    ["limits-high", { limits: { outputLines: 2000, outputKb: 50 } }],
    ["researcher", { shorten: false }],
  ] as const) {
    const spill = join(dir, `pi-bash-${label}.log`);
    const taskDir = join(dir, `task-${label}`);
    await disk.makeFolder(taskDir);
    await disk.write(spill, "line\n".repeat(400));
    const handlers = new Map<
      string,
      (event: unknown, ctx: unknown) => Promise<unknown>
    >();
    createShortOutputs({
      disk,
      keep: async () => ({ dir: taskDir }),
      skillDirs: () => [],
      ...("limits" in opts ? { limits: () => outputLimits(opts.limits) } : {}),
      ...("shorten" in opts ? { shorten: opts.shorten } : {}),
    })({
      on: (
        name: string,
        fn: (event: unknown, ctx: unknown) => Promise<unknown>,
      ) => handlers.set(name, fn),
    } as never);
    const onResult = handlers.get("tool_result");
    if (!onResult) throw new Error("missing tool_result handler");
    const out = (await onResult(
      {
        toolName: "bash",
        toolCallId: `c-${label}`,
        ...("parentToolCallId" in opts
          ? { parentToolCallId: opts.parentToolCallId }
          : {}),
        input: { command: "seq 1 400" },
        content: [
          {
            type: "text",
            text: `line\n\n[Showing lines 350-400 of 400. Full output: ${spill}]`,
          },
        ],
        details: {
          truncation: {
            truncated: true,
            content: "line",
            totalLines: 400,
            totalBytes: 2000,
          },
          fullOutputPath: spill,
        },
        isError: false,
      },
      { cwd: dir },
    )) as
      | {
          content: Array<{ type: string; text: string }>;
          details: { fullOutputPath: string };
        }
      | undefined;
    expect(disk.kind(spill)).toBeNull();
    expect(out).toBeDefined();
    if (!out) throw new Error("expected tool_result output");
    expect(out.details.fullOutputPath.startsWith(taskDir)).toBe(true);
    expect(disk.kind(out.details.fullOutputPath)).toBe("file");
    const first = out.content[0];
    if (!first) throw new Error("expected first content item");
    expect(first.text).toContain(out.details.fullOutputPath);
    expect(first.text).not.toContain(spill);
  }
});

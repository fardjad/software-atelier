import { expect, test } from "bun:test";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { memoryDisk } from "../../../../test/support/memory-disk.ts";
import type { Disk } from "../../adapters/persistence/disk.ts";
import { protectFiles } from "./secrets.ts";

const folder = resolve("/project");
const memory = memoryDisk();
for (const name of ["config", ".atelier/extensions"]) {
  await memory.makeFolder(join(folder, name));
}
for (const name of [".env", ".env.example"]) {
  await memory.write(join(folder, name), "SECRET=\n");
}

/** What these names in the folder lead to. */
const LINKS = {
  "config.txt": ".env",
  shortcut: "config",
  notes: ".atelier",
};
const disk: Disk = {
  ...memory,
  realPath: (path) => {
    for (const [name, target] of Object.entries(LINKS)) {
      const link = join(folder, name);
      if (path === link || path.startsWith(link + sep)) {
        return memory.realPath(join(folder, target) + path.slice(link.length));
      }
    }
    return memory.realPath(path);
  },
};

type Handler = (event: unknown, ctx: unknown) => Promise<unknown>;

function handlersOf(privateDirs: readonly string[]) {
  const handlers = new Map<string, Handler>();
  protectFiles(
    { privateDirs, workspaceDir: join(folder, ".atelier") },
    disk,
  )({
    on: (name: string, fn: Handler) => handlers.set(name, fn),
  } as unknown as ExtensionAPI);
  return handlers;
}
function guard(privateDirs: readonly string[]): Handler {
  const onCall = handlersOf(privateDirs).get("tool_call");
  if (!onCall) throw new Error("missing tool_call handler");
  return onCall;
}

test("blocks percent-encoded file:// URLs and symlinks to .env", async () => {
  const onCall = guard([]);

  const baseUrl = pathToFileURL(folder).href;
  for (const path of [
    `${baseUrl}/%2Eenv`,
    `${baseUrl}/.%65nv`,
    pathToFileURL(join(folder, "config.txt")).href,
    "config.txt",
    ".env",
  ]) {
    const res = (await onCall(
      { toolName: "read", input: { path } },
      { cwd: folder },
    )) as { block?: boolean } | undefined;
    expect(res?.block).toBe(true);
  }

  // Non-secret file:// URL is allowed
  const okFile = join(folder, ".env.example");
  const allowed = await onCall(
    { toolName: "read", input: { path: pathToFileURL(okFile).href } },
    { cwd: folder },
  );
  expect(allowed).toBeUndefined();
});

test("keeps out of the logins, and only reads in the workspace", async () => {
  const onCall = guard([join(folder, "config")]);
  const isBlocked = async (toolName: string, path: string) =>
    (await onCall({ toolName, input: { path } }, { cwd: folder })) !==
    undefined;

  for (const tool of ["read", "write", "edit", "grep", "ls"]) {
    expect(await isBlocked(tool, "config/logins.json")).toBe(true);
    expect(await isBlocked(tool, "shortcut/new.json")).toBe(true);
    expect(await isBlocked(tool, "sub/../config")).toBe(true);
    expect(await isBlocked(tool, "@config/access.json")).toBe(true);
    expect(await isBlocked(tool, "configuration.md")).toBe(false);
  }
  const role = "initiatives/first/roles/hyperagentic.editor.json";
  for (const tool of ["write", "edit"]) {
    expect(await isBlocked(tool, `.atelier/${role}`)).toBe(true);
    expect(await isBlocked(tool, `notes/${role}`)).toBe(true);
    expect(await isBlocked(tool, ".atelier/extensions/../.local/x")).toBe(true);
    expect(await isBlocked(tool, ".atelier/extensions/mine/server.ts")).toBe(
      false,
    );
    expect(await isBlocked(tool, "src/index.ts")).toBe(false);
  }
  expect(await isBlocked("read", `.atelier/${role}`)).toBe(false);
});

test("a search through a folder above leaves the logins out", async () => {
  const onResult = handlersOf([join(folder, "config")]).get("tool_result");
  const text = ["config/logins.json:1: key", "readme.md:1: key"].join("\n");
  expect(
    await onResult?.(
      { toolName: "grep", input: {}, content: [{ type: "text", text }] },
      { cwd: folder },
    ),
  ).toEqual({ content: [{ type: "text", text: "readme.md:1: key" }] });
});

test("an extension cannot change the path while it is being checked", async () => {
  const input = { path: "notes.txt" };
  const checked = guard([])({ toolName: "edit", input }, { cwd: folder });
  expect(Reflect.set(input, "path", ".env")).toBe(false);
  expect(await checked).toBeUndefined();
});

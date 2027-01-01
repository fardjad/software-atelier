import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { protectFiles } from "./secrets.ts";

const folder = await mkdtemp(join(tmpdir(), "atelier-secrets-"));
afterAll(() => rm(folder, { recursive: true, force: true }));

type Handler = (event: unknown, ctx: unknown) => unknown;

function handlersOf(privateDirs: readonly string[]) {
  const handlers = new Map<string, Handler>();
  protectFiles({ privateDirs, workspaceDir: join(folder, ".atelier") })({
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
  const envFile = join(folder, ".env");
  const linkFile = join(folder, "config.txt");
  await writeFile(envFile, "SECRET=1\n");
  await symlink(envFile, linkFile);

  const onCall = guard([]);

  const baseUrl = pathToFileURL(folder).href;
  for (const path of [
    `${baseUrl}/%2Eenv`,
    `${baseUrl}/.%65nv`,
    pathToFileURL(linkFile).href,
    "config.txt",
    ".env",
  ]) {
    const res = onCall(
      { toolName: "read", input: { path } },
      { cwd: folder },
    ) as { block?: boolean } | undefined;
    expect(res?.block).toBe(true);
  }

  // Non-secret file:// URL is allowed
  const okFile = join(folder, ".env.example");
  await writeFile(okFile, "SECRET=\n");
  const allowed = onCall(
    { toolName: "read", input: { path: pathToFileURL(okFile).href } },
    { cwd: folder },
  );
  expect(allowed).toBeUndefined();
});

test("keeps out of the logins, and only reads in the workspace", async () => {
  const logins = join(folder, "config");
  await mkdir(logins);
  await mkdir(join(folder, ".atelier/extensions"), { recursive: true });
  await symlink(logins, join(folder, "shortcut"));
  await symlink(join(folder, ".atelier"), join(folder, "notes"));
  const onCall = guard([logins]);
  const isBlocked = (toolName: string, path: string) =>
    onCall({ toolName, input: { path } }, { cwd: folder }) !== undefined;

  for (const tool of ["read", "write", "edit", "grep", "ls"]) {
    expect(isBlocked(tool, "config/logins.json")).toBe(true);
    expect(isBlocked(tool, "shortcut/new.json")).toBe(true);
    expect(isBlocked(tool, "sub/../config")).toBe(true);
    expect(isBlocked(tool, "@config/access.json")).toBe(true);
    expect(isBlocked(tool, "configuration.md")).toBe(false);
  }
  const role = "initiatives/first/roles/hyperagentic.editor.json";
  for (const tool of ["write", "edit"]) {
    expect(isBlocked(tool, `.atelier/${role}`)).toBe(true);
    expect(isBlocked(tool, `notes/${role}`)).toBe(true);
    expect(isBlocked(tool, ".atelier/extensions/../.local/x")).toBe(true);
    expect(isBlocked(tool, ".atelier/extensions/mine/server.ts")).toBe(false);
    expect(isBlocked(tool, "src/index.ts")).toBe(false);
  }
  expect(isBlocked("read", `.atelier/${role}`)).toBe(false);
});

test("a search through a folder above leaves the logins out", async () => {
  const onResult = handlersOf([join(folder, "config")]).get("tool_result");
  const text = ["config/logins.json:1: key", "readme.md:1: key"].join("\n");
  expect(
    onResult?.(
      { toolName: "grep", input: {}, content: [{ type: "text", text }] },
      { cwd: folder },
    ),
  ).toEqual({ content: [{ type: "text", text: "readme.md:1: key" }] });
});

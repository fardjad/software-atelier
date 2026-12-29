import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { protectSecrets } from "./secrets.ts";

const folder = await mkdtemp(join(tmpdir(), "atelier-secrets-"));
afterAll(() => rm(folder, { recursive: true, force: true }));

test("blocks percent-encoded file:// URLs and symlinks to .env", async () => {
  const envFile = join(folder, ".env");
  const linkFile = join(folder, "config.txt");
  await writeFile(envFile, "SECRET=1\n");
  await symlink(envFile, linkFile);

  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  protectSecrets({
    on: (name: string, fn: (event: unknown, ctx: unknown) => unknown) =>
      handlers.set(name, fn),
  } as unknown as ExtensionAPI);
  const onCall = handlers.get("tool_call");
  if (!onCall) throw new Error("missing tool_call handler");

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

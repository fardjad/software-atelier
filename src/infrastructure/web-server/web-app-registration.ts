import { mkdir, realpath, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ensureWorkspaceKey } from "../adapters/access/workspace-id.ts";
import { tryFileLock } from "../adapters/persistence/workspace-lock.ts";
import { DEFAULT_WEB_APP_PORT, webAppAddressFile } from "../shared/web-app.ts";

/** Claims the workspace independently of its advertised address, which can survive a crash. */
export async function registerWebApp(workspaceDir: string) {
  await mkdir(workspaceDir, { recursive: true });
  const workspace = await realpath(workspaceDir);
  const address = webAppAddressFile(workspace);
  const local = dirname(address);
  await mkdir(local, { recursive: true });
  await ensureWorkspaceKey(workspace);
  const release = tryFileLock(join(local, "web-app.lock"));
  if (!release)
    throw new Error(
      `A web app already runs for ${workspace}. Stop it before running atelier serve again.`,
    );

  let published = false;
  return {
    workspace,
    async publish(url: string) {
      const tmp = `${address}.${crypto.randomUUID()}.tmp`;
      try {
        await Bun.write(tmp, JSON.stringify({ url }));
        await rename(tmp, address);
        published = true;
      } finally {
        await rm(tmp, { force: true });
      }
    },
    async close() {
      try {
        if (published) await rm(address, { force: true });
      } finally {
        release();
      }
    },
  };
}

export function bindWebApp<T>(
  port: number | undefined,
  bind: (port: number) => T,
  defaultPort = DEFAULT_WEB_APP_PORT,
): T {
  if (port !== undefined) return bind(port);
  for (let next = defaultPort; ; next++) {
    try {
      return bind(next);
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== "EADDRINUSE" || next >= 65535) throw error;
    }
  }
}

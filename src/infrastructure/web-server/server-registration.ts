import { dirname, join } from "node:path";
import { ensureWorkspaceKey } from "../adapters/access/workspace-id.ts";
import { DISK, type Disk, replaceFile } from "../adapters/persistence/disk.ts";
import { DEFAULT_SERVER_PORT, serverAddressFile } from "../shared/server.ts";

/** Claims the workspace independently of its advertised address, which can survive a crash. */
export async function registerServer(workspaceDir: string, disk: Disk = DISK) {
  await disk.makeFolder(workspaceDir);
  const workspace = await disk.realPath(workspaceDir);
  const address = serverAddressFile(workspace);
  const local = dirname(address);
  await disk.makeFolder(local);
  await ensureWorkspaceKey(workspace, disk);
  const release = disk.tryLock(join(local, "server.lock"));
  if (!release)
    throw new Error(
      `An Atelier server already runs for ${workspace}. Stop it before running atelier serve again.`,
    );

  let published = false;
  return {
    workspace,
    async publish(url: string) {
      await replaceFile(disk, address, JSON.stringify({ url }));
      published = true;
    },
    async close() {
      try {
        if (published) await disk.removeTree(address);
      } finally {
        release();
      }
    },
  };
}

export function bindServer<T>(
  port: number | undefined,
  bind: (port: number) => T,
  defaultPort = DEFAULT_SERVER_PORT,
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

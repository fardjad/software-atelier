/** Finds the server of a workspace on this machine by the address that it saved. */
import { DISK, type Disk } from "../adapters/persistence/disk.ts";
import { serverAddressSchema } from "../protocol/server.ts";
import {
  askServer,
  isOnThisMachine,
  type Server,
  serverAddressFile,
} from "./server.ts";

/** An address is only a hint: the server must confirm which workspace it serves. */
export async function findServer(
  workspace: string,
  disk: Disk = DISK,
): Promise<Server | null> {
  try {
    const folder = await disk.realPath(workspace);
    const { url } = serverAddressSchema.parse(
      JSON.parse(await disk.read(serverAddressFile(folder))),
    );
    if (!isOnThisMachine(url) || new URL(url).origin !== url) return null;
    const server = await askServer(url);
    return server?.workspace === folder ? server : null;
  } catch {
    // The address is absent, or cannot be read.
    return null;
  }
}

/** Finds the web app of a workspace on this machine by the address that it saved. */
import { DISK, type Disk } from "../adapters/persistence/disk.ts";
import { webAppAddressSchema } from "../protocol/web-app.ts";
import {
  askWebApp,
  isOnThisMachine,
  type WebApp,
  webAppAddressFile,
} from "./web-app.ts";

/** An address is only a hint: the web app must confirm which workspace it serves. */
export async function findWebApp(
  workspace: string,
  disk: Disk = DISK,
): Promise<WebApp | null> {
  try {
    const folder = await disk.realPath(workspace);
    const { url } = webAppAddressSchema.parse(
      JSON.parse(await disk.read(webAppAddressFile(folder))),
    );
    if (!isOnThisMachine(url) || new URL(url).origin !== url) return null;
    const webApp = await askWebApp(url);
    return webApp?.workspace === folder ? webApp : null;
  } catch {
    // The address is absent, or cannot be read.
    return null;
  }
}

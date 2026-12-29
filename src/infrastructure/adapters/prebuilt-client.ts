/** Where the built browser app of the package is, for the web app and the export. */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const skillRoot = dirname(
  dirname(dirname(dirname(fileURLToPath(import.meta.url)))),
);
export const prebuiltAssetsDir = join(skillRoot, "dist/client");

export function hasClient(dir: string): boolean {
  return (
    existsSync(join(dir, "client.js")) && existsSync(join(dir, "styles.css"))
  );
}

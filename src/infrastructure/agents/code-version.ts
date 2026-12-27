/** Tells whether two processes of Atelier run the same code. */
import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { getEmbeddedAssets } from "../../embedded-assets.ts";

const SOURCE = fileURLToPath(new URL("../..", import.meta.url));

/** The folder with the source of Atelier, or undefined in the standalone program. */
export const sourceFolder = (): string | undefined =>
  getEmbeddedAssets()
    ? undefined
    : fileURLToPath(new URL("../../..", import.meta.url));

/** Changes with every file that a controller can load. Read it when the process starts. */
export function codeVersion(dir: string = SOURCE): string {
  const embedded = getEmbeddedAssets();
  if (embedded) return embedded.version;
  const hash = createHash("sha256");
  const visit = (folder: string) => {
    const entries = readdirSync(folder, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        // The browser has its own way to get new code.
        if (entry.name !== "client" && entry.name !== "testing") visit(path);
      } else if (/(?<!\.test)\.tsx?$/.test(entry.name)) {
        const { size, mtimeMs } = statSync(path);
        hash.update(`${relative(dir, path)}\0${size}\0${mtimeMs}\0`);
      }
    }
  };
  visit(dir);
  return hash.digest("hex").slice(0, 16);
}

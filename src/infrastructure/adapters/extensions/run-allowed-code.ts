/**
 * Runs the server code of extensions, and only what somebody allowed. Atelier can miss an import
 * when it looks for the code of an extension, and a file can change after that. So whenever such
 * code imports something, this checks the file again, and Bun runs exactly what was checked.
 */
import { readFileSync } from "node:fs";
import { createRequire, isBuiltin } from "node:module";
import { dirname, extname } from "node:path";
import type { ExtensionCode } from "./extension-code.ts";
import { isAtelierFile } from "./extension-code.ts";
import { hasPackage, LOADERS, packageNameOf, usesMacros } from "./imports.ts";

export const hiddenImportText = (path: string) =>
  `It uses ${path} in a way that Atelier cannot see before it runs the code, so nobody was asked about this file. Write its path into a normal import.`;

/** By the path of an extension's entry. Loaded code stays in memory, so the first one counts. */
const running = new Set<string>();
/** The hashes that each file may have. Two extensions can use the same package. */
const allowed = new Map<string, Set<string>>();
let watching = false;
/** Asking Bun for a path asks this plugin as well. */
let asking = false;

/** Imports a file of the code that somebody allowed. */
export function importAllowed(entry: string, code: ExtensionCode) {
  if (!running.has(entry)) {
    running.add(entry);
    for (const [path, hash] of code.files) {
      const hashes = allowed.get(path) ?? new Set();
      allowed.set(path, hashes.add(hash));
    }
  }
  if (!watching) {
    watching = true;
    Bun.plugin(onlyAllowed);
  }
  return import(entry);
}

const onlyAllowed: Bun.BunPlugin = {
  name: "atelier-allowed-extensions",
  setup(build) {
    build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
      if (asking) return undefined;
      // It is not looked up again, because a link could lead elsewhere by now.
      if (running.has(path)) return { path };
      if (!allowed.has(importer)) return undefined;
      if (isBuiltin(path) || path === "bun" || path.startsWith("bun:")) {
        return undefined;
      }
      const found = lookUp(path, importer, kind.startsWith("require"));
      if (!allowed.has(found) && !isAtelierFile(found)) {
        throw new Error(hiddenImportText(found));
      }
      return { path: found };
    });
    build.onLoad({ filter: /.*/ }, ({ path }) => {
      const hashes = allowed.get(path);
      if (!hashes) return undefined;
      const contents = readFileSync(path);
      if (!hashes.has(Bun.CryptoHasher.hash("sha256", contents, "hex"))) {
        throw new Error(
          `${path} changed after Atelier loaded the extension that uses it. Allow the extension again in the browser, and restart Atelier.`,
        );
      }
      const loader = LOADERS[extname(path)];
      if (usesMacros(path, contents.toString())) throw new Error(MACRO_TEXT);
      // Bun reads what is no code itself, because only it knows how the import wants to have it.
      return loader && { contents, loader };
    });
  },
};

export const MACRO_TEXT =
  "It uses a macro of Bun, which runs while the code is built. Extensions cannot do that.";

function lookUp(path: string, importer: string, isRequire: boolean): string {
  const name = packageNameOf(path);
  asking = true;
  try {
    return isRequire
      ? createRequire(importer).resolve(path)
      : Bun.resolveSync(path, dirname(importer));
  } catch (err) {
    // Bun would look for it online.
    if (name && !hasPackage(name, dirname(importer))) {
      throw new Error(
        `The package "${name}" is not installed. Install it, and allow the extension again in the browser.`,
      );
    }
    throw err;
  } finally {
    asking = false;
  }
}

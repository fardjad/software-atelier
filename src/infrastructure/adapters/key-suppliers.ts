/** Loads the extensions that supply keys. Nothing of them runs before the user allowed it. */

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModelKeySupplier } from "../../model/index.ts";
import type { KeyExtension } from "../protocol/controller.ts";

export interface SuppliedKey {
  readonly key: string;
  readonly expiresAt?: number;
}

/** Asks the extensions of the workspace for a key. */
export interface KeySuppliers {
  readonly names: () => readonly string[];
  /** Identifies the code of an extension, so that a change needs a new permission. */
  readonly version: (name: string) => Promise<string>;
  readonly supply: (
    name: string,
    request: { readonly roleId: string; readonly rejected: boolean },
  ) => Promise<SuppliedKey>;
}

const TIMEOUT_MS = 30_000;

async function versionOf({ module }: KeyExtension): Promise<string> {
  const dir = dirname(module);
  const files: string[] = [];
  const visit = async (folder: string) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await visit(path);
      else files.push(path);
    }
  };
  await visit(dir);
  const hash = createHash("sha256");
  for (const file of files.sort()) {
    hash.update(`${relative(dir, file)}\0`);
    hash.update(
      createHash("sha256")
        .update(await readFile(file))
        .digest(),
    );
  }
  return hash.digest("hex");
}

export function createKeySuppliers(
  initiativeId: string,
  extensions: () => readonly KeyExtension[],
): KeySuppliers {
  /** Code that was loaded stays loaded, so another version needs another process. */
  const loaded = new Map<
    string,
    { readonly version: string; readonly supplier: ModelKeySupplier }
  >();
  const find = (name: string) => {
    const found = extensions().find((x) => x.name === name);
    if (!found) throw new Error(`There is no extension "${name}".`);
    return found;
  };
  const load = async (name: string): Promise<ModelKeySupplier> => {
    const extension = find(name);
    const version = await versionOf(extension);
    const known = loaded.get(name);
    if (known?.version === version) return known.supplier;
    const module = (await import(
      `${pathToFileURL(extension.module).href}?v=${version.slice(0, 12)}`
    )) as {
      readonly modelKeys?: ModelKeySupplier;
      readonly default?: { readonly modelKeys?: ModelKeySupplier };
    };
    const supplier = module.modelKeys ?? module.default?.modelKeys;
    if (!supplier) throw new Error(`"${name}" supplies no keys.`);
    loaded.set(name, { version, supplier });
    return supplier;
  };
  return {
    names: () => extensions().map((x) => x.name),
    version: async (name) => versionOf(find(name)),
    supply: async (name, { roleId, rejected }) => {
      const supplier = await load(name);
      const result = await Promise.race([
        supplier.getKey({
          initiativeId,
          roleId,
          rejected,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        }),
        Bun.sleep(TIMEOUT_MS).then(() => {
          throw new Error("It took too long.");
        }),
      ]);
      const expiresAt = Date.parse(result.expiresAt ?? "");
      return {
        key: result.key,
        ...(Number.isNaN(expiresAt) ? {} : { expiresAt }),
      };
    },
  };
}

/** Loads the extensions that supply keys. Nothing of them runs before somebody allowed it. */

import { dirname } from "node:path";
import type { ModelKeySupplier } from "../../model/index.ts";
import type { KeyExtension } from "../protocol/controller.ts";
import type { ExtensionAllowedCall } from "../protocol/extensions.ts";
import { extensionAt } from "./extensions/discover.ts";
import {
  type ExtensionCode,
  readExtensionCode,
} from "./extensions/extension-code.ts";
import { importAllowed } from "./extensions/run-allowed-code.ts";
import { DISK, type Disk } from "./persistence/disk.ts";

export interface SuppliedKey {
  readonly key: string;
  readonly expiresAt?: number;
}

/** Somebody has to do something before the extension can supply a key. It contains no login. */
export class KeyExtensionWaitsError extends Error {}

/** Asks the extensions of the workspace for a key. */
export interface KeySuppliers {
  readonly names: () => readonly string[];
  /** Fails with a `KeyExtensionWaitsError` if the code of the extension may not run. */
  readonly supply: (
    name: string,
    request: { readonly roleId: string; readonly rejected: boolean },
  ) => Promise<SuppliedKey>;
}

const TIMEOUT_MS = 30_000;

export function createKeySuppliers(options: {
  readonly initiativeId: string;
  readonly extensions: () => readonly KeyExtension[];
  /** Whether somebody allowed exactly this code. Waits while the web app is away. */
  readonly isAllowed: (code: ExtensionAllowedCall) => Promise<boolean>;
  /** Where the extensions are, if not on the disk of this machine. */
  readonly disk?: Disk | undefined;
}): KeySuppliers {
  const { initiativeId, extensions, isAllowed, disk = DISK } = options;
  /** Code that was imported stays in memory, so other code needs another process. */
  const loaded = new Map<
    string,
    {
      readonly digest: string;
      readonly module: Promise<ModelKeySupplier | undefined>;
    }
  >();

  const load = async (name: string): Promise<ModelKeySupplier> => {
    const found = extensions().find((x) => x.name === name);
    if (!found) {
      throw new KeyExtensionWaitsError(
        `The extension "${name}" is missing, or nobody has allowed it in the browser.`,
      );
    }
    const extension = extensionAt(dirname(found.module), disk);
    const { folder } = extension;
    const code = readExtensionCode(extension, disk);
    const digest = code?.digest;
    if (!digest || !(await isAllowed({ folder, digest }))) {
      throw new KeyExtensionWaitsError(
        `The extension "${name}" changed. Allow it again in the browser to continue.`,
      );
    }
    const known = loaded.get(name);
    if (known && known.digest !== digest) {
      throw new KeyExtensionWaitsError(
        `The extension "${name}" changed, and the controller still has the code from before. Restart the controller.`,
      );
    }
    const module = known?.module ?? importSupplier(code, disk);
    loaded.set(name, { digest, module });
    const supplier = await module;
    if (!supplier) throw new Error(`"${name}" supplies no keys.`);
    return supplier;
  };

  return {
    names: () => extensions().map((x) => x.name),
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

async function importSupplier(
  code: ExtensionCode,
  disk: Disk,
): Promise<ModelKeySupplier | undefined> {
  if (!code.serverEntry) return undefined;
  const module = (await importAllowed(code.serverEntry, code, disk)) as {
    readonly modelKeys?: ModelKeySupplier;
    readonly default?: { readonly modelKeys?: ModelKeySupplier };
  };
  return module.modelKeys ?? module.default?.modelKeys;
}

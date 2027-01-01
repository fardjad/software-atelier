/**
 * What a program from `scripts/try-atelier.ts` uses instead of your account: a folder of its own,
 * with a file in place of the password store. No released program contains this.
 */
import { dirname, join } from "node:path";
import {
  DISK,
  type Disk,
  replaceFile,
} from "../src/infrastructure/adapters/persistence/disk.ts";
import {
  MissingSecretStoreError,
  type SecretStore,
} from "../src/infrastructure/adapters/secret-store.ts";
import type { Machine } from "../src/infrastructure/shared/machine.ts";

export const trialMachine = (
  folder: string,
  {
    passwordStore = true,
    disk = DISK,
  }: {
    /** Without a password store, keys only come from variables. */
    readonly passwordStore?: boolean;
    readonly disk?: Disk;
  } = {},
): Machine => ({
  configFolder: join(folder, "config"),
  disk,
  piDir: join(folder, "pi"),
  // The file with the link stays in the folder, and no window opens on your screen.
  browser: { home: folder, open: async () => true },
  secrets: passwordStore
    ? secretsInFile(join(folder, "secrets.json"), disk)
    : noSecretStore,
});

export const noSecretStore: SecretStore = {
  get: () => Promise.reject(new MissingSecretStoreError()),
  set: () => Promise.reject(new MissingSecretStoreError()),
  delete: () => Promise.reject(new MissingSecretStoreError()),
};

function secretsInFile(path: string, disk: Disk): SecretStore {
  const read = async (): Promise<Record<string, string>> => {
    try {
      return JSON.parse(await disk.read(path));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
  };
  const save = async (secrets: Record<string, string>) => {
    await disk.makeFolder(dirname(path));
    await replaceFile(disk, path, JSON.stringify(secrets, null, 2));
  };
  return {
    get: async (name) => (await read())[name] ?? null,
    set: async (name, value) => save({ ...(await read()), [name]: value }),
    delete: async (name) => {
      const { [name]: _gone, ...others } = await read();
      await save(others);
    },
  };
}

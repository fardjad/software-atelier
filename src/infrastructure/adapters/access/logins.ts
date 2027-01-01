/**
 * The logins of the CLI on this machine, one for each web app. The keys are in the password store,
 * and `logins.json` in the configuration folder says which there are and which folder uses which.
 * Only where there is no password store, the keys are in that file too.
 */
import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { z } from "zod";
import { WorkspaceLock } from "../persistence/workspace-lock.ts";
import { MissingSecretStoreError, type SecretStore } from "../secret-store.ts";
import { ensureWorkspaceKey, readWorkspaceKey } from "./workspace-id.ts";

const FILE = "logins.json";

const loginSchema = z.looseObject({
  publicKey: z.string(),
  workspace: z.string(),
  address: z.string(),
  keyId: z.string(),
  /** Whether the password store has a key for it. */
  inStore: z.boolean(),
  /** The key, if it was saved where there was no password store. */
  key: z.string().optional(),
});
const fileSchema = z.looseObject({
  logins: z.record(z.string(), loginSchema),
  /** Which login a folder uses whose web app is elsewhere. */
  folders: z.record(z.string(), z.string()),
});
type LoginsFile = z.infer<typeof fileSchema>;

export type SavedLogin = Readonly<z.infer<typeof loginSchema>>;
type Identity = Pick<SavedLogin, "publicKey" | "workspace">;

const idOf = ({ publicKey, workspace }: Identity): string =>
  createHash("sha256")
    .update(JSON.stringify([publicKey, workspace]))
    .digest("base64url");
const nameInStore = (id: string) => `login:${id}`;

export class Logins {
  readonly #folder: string;
  readonly #path: string;
  readonly #secrets: () => SecretStore;
  readonly #lock: WorkspaceLock;
  /** So that a listener does not open the password store again and again. */
  readonly #known = new Map<string, string>();

  /** `secrets` is asked only when it is needed, because some systems have no password store. */
  constructor(folder: string, secrets: () => SecretStore) {
    this.#folder = folder;
    this.#path = join(folder, FILE);
    this.#secrets = secrets;
    this.#lock = new WorkspaceLock(join(folder, "logins.lock"));
  }

  async find(identity: Identity): Promise<SavedLogin | null> {
    return (await this.#read()).logins[idOf(identity)] ?? null;
  }

  /** The one that a folder uses whose web app is elsewhere. */
  async ofFolder(workspaceDir: string): Promise<SavedLogin | null> {
    const folder = await nameOfFolder(workspaceDir);
    const { folders, logins } = await this.#read();
    const id = folder === null ? undefined : folders[folder];
    return (id === undefined ? undefined : logins[id]) ?? null;
  }

  /** The login of a workspace on this machine, also while its web app does not run. */
  async ofWorkspace(workspaceDir: string): Promise<SavedLogin | null> {
    const workspace = await readWorkspaceKey(workspaceDir);
    const { logins } = await this.#read();
    return (
      Object.values(logins).find((login) => login.workspace === workspace) ??
      null
    );
  }

  /** Looks in the password store first, and then in the file. */
  async keyOf(login: SavedLogin): Promise<string | null> {
    const known = this.#known.get(login.keyId);
    if (known) return known;
    const saved = login.inStore
      ? await this.#secrets()
          .get(nameInStore(idOf(login)))
          .catch(ignoreMissing)
      : null;
    const key = saved ?? login.key ?? null;
    if (key) this.#known.set(login.keyId, key);
    return key;
  }

  /** Fails if there is a password store that does not open, before somebody makes a key. */
  async check(): Promise<void> {
    await this.#secrets().get(nameInStore("check")).catch(ignoreMissing);
  }

  /** Saves a login in place of the one before it. */
  async save(
    login: Identity & Pick<SavedLogin, "address" | "keyId">,
    key: string,
  ): Promise<void> {
    const id = idOf(login);
    await this.#change(async (file) => {
      const inStore = await this.#secrets()
        .set(nameInStore(id), key)
        .then(() => true, ignoreMissing);
      const { publicKey, workspace, address, keyId } = login;
      return {
        ...file,
        logins: {
          ...file.logins,
          [id]: {
            publicKey,
            workspace,
            address,
            keyId,
            inStore: Boolean(inStore),
            ...(inStore ? {} : { key }),
          },
        },
      };
    });
  }

  /**
   * Lets a folder use a login. It counts for the folder together with the random id in it, so
   * another project that is put there later has none.
   */
  async link(workspaceDir: string, identity: Identity): Promise<void> {
    const folder = await nameOfFolder(workspaceDir, true);
    if (folder === null) return;
    // The web app of this folder is on this machine, and is found without this.
    if (folder === identity.workspace) return;
    await this.#change(async (file) => ({
      ...file,
      folders: { ...file.folders, [folder]: idOf(identity) },
    }));
  }

  /** Deletes a login everywhere. False if the password store that has its key is not there. */
  async delete(identity: Identity): Promise<boolean> {
    const id = idOf(identity);
    let isGone = true;
    await this.#change(async (file) => {
      if (file.logins[id]?.inStore) {
        isGone =
          (await this.#secrets()
            .delete(nameInStore(id))
            .then(() => true, ignoreMissing)) !== null;
      }
      const { [id]: _gone, ...logins } = file.logins;
      return {
        ...file,
        logins,
        folders: Object.fromEntries(
          Object.entries(file.folders).filter(([, used]) => used !== id),
        ),
      };
    });
    return isGone;
  }

  async #read(): Promise<LoginsFile> {
    let text: string;
    try {
      text = await readFile(this.#path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return { logins: {}, folders: {} };
      }
      throw err;
    }
    try {
      return fileSchema.parse(JSON.parse(text));
    } catch {
      throw new Error(
        `Atelier cannot read its logins: ${this.#path} is damaged. Move it away, and sign in again.`,
      );
    }
  }

  async #change(
    apply: (file: LoginsFile) => Promise<LoginsFile>,
  ): Promise<void> {
    await mkdir(this.#folder, { recursive: true, mode: 0o700 });
    await this.#lock.run(async () => {
      const next = await apply(await this.#read());
      const temporary = `${this.#path}.${crypto.randomUUID()}.tmp`;
      try {
        const file = await open(temporary, "wx", 0o600);
        try {
          await file.writeFile(`${JSON.stringify(next, null, 2)}\n`);
          await file.sync();
        } finally {
          await file.close();
        }
        await rename(temporary, this.#path);
      } finally {
        await rm(temporary, { force: true });
      }
    });
  }
}

/**
 * A folder without a workspace counts by its path. One with a workspace that has no random id has
 * no name, unless `make` says to save an id.
 */
async function nameOfFolder(
  workspaceDir: string,
  make = false,
): Promise<string | null> {
  const isThere = await realpath(workspaceDir).then(
    () => true,
    () => false,
  );
  if (isThere) {
    return make
      ? ensureWorkspaceKey(workspaceDir)
      : readWorkspaceKey(workspaceDir);
  }
  const path = resolve(workspaceDir);
  const parent = await realpath(dirname(path)).catch(() => dirname(path));
  return `path:${join(parent, basename(path))}`;
}

/** Where there is no password store, the file has the keys. One that does not open is no reason. */
function ignoreMissing(err: unknown): null {
  if (err instanceof MissingSecretStoreError) return null;
  throw err;
}

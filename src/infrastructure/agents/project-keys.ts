/**
 * Gives a controller the part of the password store that belongs to its initiative. All projects
 * on a machine share that store, and it cannot list its entries. The name of each entry therefore
 * has the local name of the initiative and the folder of the workspace, and the workspace keeps a
 * list of these names. The values are only in the password store.
 */
import { findLocalName, idInLocalName } from "../../model/index.ts";
import type { SecretStore } from "./secret-store.ts";

/** What the web app knows about the entries. */
export interface SavedKeys {
  /** The folder of the workspace. */
  readonly folder: string;
  /** Null if the initiative is not in the workspace now. */
  readonly initiative: {
    readonly localName: string;
    readonly names: readonly string[];
  } | null;
  /** The entries of deleted initiatives, by local name. */
  readonly deleted: Readonly<Record<string, readonly string[]>>;
}

export interface SavedKeysChange {
  /** A local name. */
  readonly initiative: string;
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
  /** Set if the initiative was deleted, and these entries are gone. */
  readonly deleted?: boolean;
}

export interface SavedKeysList {
  readonly read: () => Promise<SavedKeys>;
  readonly change: (change: SavedKeysChange) => Promise<void>;
}

const entryName = (localName: string, own: string, folder: string) =>
  `${localName}/${own} in ${folder}`;

/** The first two parts have no spaces, but the folder can have some. */
const ENTRY = /^([^/\s]+)\/(\S+) in (.+)$/s;

function readEntryName(name: string) {
  const [, localName = "", own = "", folder = ""] = ENTRY.exec(name) ?? [];
  return { localName, own, folder };
}

/**
 * Tidies the entries of this workspace, and returns the store for one initiative. Null if the
 * initiative is not there.
 */
export async function openProjectKeys(options: {
  readonly store: SecretStore;
  readonly list: SavedKeysList;
  readonly log: (text: string) => void;
}): Promise<SecretStore | null> {
  const { store, list, log } = options;
  const { folder, initiative, deleted } = await list.read();
  /** The folder can be a copy, and its list then names the entries of the original. */
  const isOurs = (name: string) => readEntryName(name).folder === folder;

  for (const [localName, names] of Object.entries(deleted)) {
    const id = idInLocalName(localName) ?? localName;
    try {
      const ours = names.filter(isOurs);
      for (const name of ours) await store.delete(name);
      await list.change({
        initiative: localName,
        remove: names,
        deleted: true,
      });
      if (ours.length > 0) {
        log(`Removed the keys and logins of the deleted initiative "${id}".`);
      }
    } catch {
      log(
        `The keys and logins of the deleted initiative "${id}" could not be removed from the password store. The next start of a controller tries it again.`,
      );
    }
  }
  if (!initiative) return null;

  const { localName } = initiative;
  const known = new Set(initiative.names);
  const add = async (name: string) => {
    if (known.has(name)) return;
    await list.change({ initiative: localName, add: [name] });
    known.add(name);
  };
  const remove = async (name: string) => {
    await store.delete(name);
    if (!known.has(name)) return;
    await list.change({ initiative: localName, remove: [name] });
    known.delete(name);
  };

  for (const before of initiative.names) {
    const entry = readEntryName(before);
    if (
      entry.folder !== folder ||
      entry.localName === localName ||
      !findLocalName(localName, [entry.localName])
    )
      continue;
    // The initiative has another id than before.
    try {
      const value = await store.get(before);
      const next = entryName(localName, entry.own, folder);
      if (value !== null) {
        await add(next);
        await store.set(next, value);
      }
      await remove(before);
    } catch {
      log(
        "A saved key or login could not get the new name of the initiative. Enter it again if it is missing.",
      );
    }
  }

  const full = (own: string) => entryName(localName, own, folder);
  return {
    get: (own) => store.get(full(own)),
    set: async (own, value) => {
      // First the name, so that no entry is left that nobody can find.
      await add(full(own));
      await store.set(full(own), value);
    },
    delete: (own) => remove(full(own)),
  };
}

/** Asks the web app, because only it changes files in the workspace. */
export function savedKeysOf(url: string, initiativeId: string): SavedKeysList {
  const ofWorkspace = new URL("/api/saved-keys", url);
  const ofInitiative = (name: string) =>
    new URL(`/api/initiatives/${encodeURIComponent(name)}/saved-keys`, url);
  const answerOf = async (response: Response) => {
    if (!response.ok) {
      const { error } = (await response.json().catch(() => ({}))) as {
        readonly error?: string;
      };
      throw new Error(error ?? "The web app had a problem.");
    }
    return response.json();
  };
  return {
    read: async () => {
      const [workspace, own] = await Promise.all([
        fetch(ofWorkspace),
        fetch(ofInitiative(initiativeId)),
      ]);
      return {
        ...((await answerOf(workspace)) as Omit<SavedKeys, "initiative">),
        initiative:
          own.status === 404
            ? null
            : ((await answerOf(own)) as SavedKeys["initiative"]),
      };
    },
    change: async ({ initiative, deleted, ...names }) => {
      await answerOf(
        await fetch(deleted ? ofWorkspace : ofInitiative(initiative), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(deleted ? { initiative, ...names } : names),
        }),
      );
    },
  };
}

/** What was done with a key, also after it ended. */
import type { ActivityEntry, KeyId } from "../../../model/index.ts";
import { findKey, requirePerson } from "../callers.ts";
import type { Here, KeyRegistry } from "../ports.ts";

/** One of the logs, with the oldest line first. */
export interface ActivityLogs {
  read(): Promise<readonly ActivityEntry[]>;
}

/** More than this is no help to anybody who looks for something odd. */
export const MOST_SHOWN = 200;

export interface KeyActivity {
  /** The newest first. */
  readonly entries: readonly ActivityEntry[];
  /** How many there are, also if not all are in `entries`. */
  readonly count: number;
}

export class ReadActivity {
  readonly #registry: KeyRegistry;
  readonly #logs: readonly ActivityLogs[];
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: KeyRegistry;
      /** Of the content of the workspace, and of its people and keys. */
      readonly logs: readonly ActivityLogs[];
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#logs = ports.logs;
    this.#here = here;
  }

  /** Your own keys, and for an admin those of everybody. */
  async ofKey(by: KeyId, id: KeyId): Promise<KeyActivity> {
    const registry = await this.#registry.read();
    const maker = requirePerson(registry, by, this.#here);
    const key = findKey(registry, maker, id, this.#here);
    const { workspace } = this.#here;
    const all = (await Promise.all(this.#logs.map((log) => log.read())))
      .flat()
      .filter(
        (entry) =>
          entry.actor?.keyId === key.id &&
          // The log of the registry is about every workspace of this machine.
          (entry.workspace ?? workspace) === workspace,
      )
      // Two changes of the same moment stay in their order.
      .reverse()
      .sort((a, b) => b.at.localeCompare(a.at));
    return { entries: all.slice(0, MOST_SHOWN), count: all.length };
  }
}

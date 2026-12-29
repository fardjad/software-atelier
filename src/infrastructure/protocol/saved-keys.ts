/** What the web app and the controller tell each other about saved keys and logins. */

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

/** What the web app tells the browser and the controller about extensions that may not run yet. */

/** A `GET` gives an `ExtensionsAnswer`. */
export const EXTENSIONS_PATH = "/api/extensions";

/** An extension whose code somebody has to allow before it runs. */
export interface WaitingExtension {
  /** The name of its folder. */
  readonly name: string;
  /** `changed` means that somebody allowed other code of it before. */
  readonly approval: "new" | "changed";
  /** Identifies the code that the user is asked about. */
  readonly digest: string;
  /** Its folder. */
  readonly path: string;
  readonly onServer: boolean;
  readonly inBrowser: boolean;
  /** The packages and files outside its folder that it uses. */
  readonly outside: readonly string[];
}

export interface ExtensionsAnswer {
  readonly waiting: readonly WaitingExtension[];
  /** The command that restarts the web app. Set if it still runs code from before a change. */
  readonly restart?: string;
}

/** The controller asks whether it may import an extension for a model key. */
export interface ExtensionAllowedCall {
  /** The name of its folder. */
  readonly folder: string;
  readonly digest: string;
}

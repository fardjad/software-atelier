import type { BuildForBrowser } from "../adapters/extensions/build-for-browser.ts";
import type { OpenFile } from "../adapters/open-browser.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import type { SecretStore } from "../adapters/secret-store.ts";
import type { ToolSearch } from "./needed-tools.ts";

/**
 * What a program uses instead of the account of the user. Only a program that is built for trying
 * Atelier out has one, so that it touches no real key. No option or variable sets it.
 */
export interface Machine {
  readonly configFolder: string;
  readonly secrets: SecretStore;
  /** Where all files are, if they are not on the disk of this machine. */
  readonly disk?: Disk | undefined;
  /** What builds the browser code of extensions, if Bun does not. */
  readonly build?: BuildForBrowser | undefined;
  /** Where the built UI is, if it is not the one of this installation. */
  readonly clientDir?: string | undefined;
  /** The folder with the skills, MCP servers, and extensions of Pi. */
  readonly piDir: string;
  /** What finds the programs that Pi needs, if this machine does not. */
  readonly tools?: ToolSearch | undefined;
  /** What gets a sign-in link instead of your browser, and the folder for the file with it. */
  readonly browser?: { readonly home: string; readonly open: OpenFile };
}

/** Where people, keys, and logins are. */
export type Account = Pick<
  Machine,
  "configFolder" | "secrets" | "disk" | "build" | "clientDir"
>;

import type { OpenFile } from "../adapters/open-browser.ts";
import type { SecretStore } from "../adapters/secret-store.ts";

/**
 * What a program uses instead of the account of the user. Only a program that is built for trying
 * Atelier out has one, so that it touches no real key. No option or variable sets it.
 */
export interface Machine {
  readonly configFolder: string;
  readonly secrets: SecretStore;
  /** The folder with the skills, MCP servers, and extensions of Pi. */
  readonly piDir: string;
  /** What gets a sign-in link instead of your browser, and the folder for the file with it. */
  readonly browser?: { readonly home: string; readonly open: OpenFile };
}

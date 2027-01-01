/** How the commands, the listener, and `export` talk to a web app: with their key, if they have one. */
import { shellQuote } from "./shell-quote.ts";
import {
  directly,
  proven,
  shownAddress,
  UnprovenWebAppError,
  type WebApp,
} from "./web-app.ts";

export const KEY_VARIABLE = "ATELIER_KEY";
export const ADDRESS_VARIABLE = "ATELIER_ADDRESS";
export const PUBLIC_KEY_VARIABLE = "ATELIER_PUBLIC_KEY";

export interface Connection {
  readonly webApp: WebApp;
  /** Null if this machine has no login for this web app, which then refuses. */
  readonly key: string | null;
  readonly keyFrom: "variable" | "login" | null;
  /** The folder that the command is for, to name it in the next command. */
  readonly workspaceDir: string;
}

/** No web app answers. `help` says what to do about it, one line each. */
export interface NoConnection {
  readonly webApp: null;
  readonly help: readonly string[];
  /** The web app is not the one of this folder, so nothing in the folder says why. */
  readonly isElsewhere?: boolean;
}

export type FindConnection = () => Promise<Connection | NoConnection>;

/** The web app does not know who asks. Nothing was changed. */
export class LoginNeededError extends Error {
  override readonly name = "LoginNeededError";
  constructor({
    webApp,
    keyFrom,
    workspaceDir,
  }: Omit<Connection, "webApp"> & { readonly webApp: Pick<WebApp, "url"> }) {
    super(
      keyFrom === "variable"
        ? `Nothing was changed. The key in ${KEY_VARIABLE} does not work for the web app at ${shownAddress(webApp.url)}. A key works in one workspace only, and it can have ended. Make a new one in the browser, or remove the variable.`
        : [
            `Nothing was changed. ${keyFrom === "login" ? "Your key for" : "You have no key for"} the web app at ${shownAddress(webApp.url)}${keyFrom === "login" ? " does not work any more" : ""}.`,
            `Get one with: ${requestCommand(workspaceDir)}`,
            "It prints a code, which the user types in the browser.",
          ].join("\n"),
    );
  }
}

export const requestCommand = (workspaceDir: string): string =>
  `atelier auth request --workspace ${shellQuote(workspaceDir)}`;

/** Asks the web app something. Throws if it does not know who asks, or does not allow it. */
export async function askWith(
  connection: Connection,
  path: string,
  init: { readonly method?: string; readonly body?: object } = {},
): Promise<Response> {
  const { key } = connection;
  // Also without a key, a command says things that only your web app should get.
  const webApp = proven(connection.webApp);
  const response = await fetch(new URL(path, webApp.url), {
    method: init.method ?? (init.body ? "POST" : "GET"),
    redirect: "error",
    // A command can take long, and giving up would not stop it.
    timeout: false,
    ...directly(webApp.url),
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  if (response.status === 401) throw new LoginNeededError(connection);
  if (response.status === 403)
    throw new NotAllowedError(await errorIn(response));
  if (response.status === 503) throw new NotNowError(await errorIn(response));
  return response;
}

/** The key works, but not for this. */
export class NotAllowedError extends Error {
  override readonly name = "NotAllowedError";
}

/** The web app cannot answer now, and did nothing. The same can work later. */
export class NotNowError extends Error {
  override readonly name = "NotNowError";
}

export async function errorIn(response: Response): Promise<string> {
  const answer = (await response.json().catch(() => null)) as {
    readonly error?: unknown;
  } | null;
  return typeof answer?.error === "string"
    ? answer.error
    : `The web app answered with ${response.status}.`;
}

/** Whether an error says why the web app refused, and not that the connection broke. */
export const isRefusal = (err: unknown): err is Error =>
  err instanceof UnprovenWebAppError ||
  err instanceof LoginNeededError ||
  err instanceof NotAllowedError ||
  err instanceof NotNowError;

/** How the CLI and the controller get a key from a person, and what they can ask about it. */
import {
  ACCESS_REQUEST_PATH,
  ALLOW_PAGE,
  type Asked,
  askedSchema,
  COLLECT_EVERY_MS,
  collectedSchema,
  KEY_PATH,
  type KeyInfo,
  keyInfoSchema,
} from "../protocol/keys.ts";
import { askWith, errorIn, LoginNeededError } from "./connection.ts";
import { TIMERS, type Timers } from "./timers.ts";
import {
  directly,
  type ProvenWebApp,
  shownAddress,
  type WebApp,
} from "./web-app.ts";

/** Whose key it is, or null if it does not work. */
export async function keyInfo(
  webApp: WebApp,
  key: string,
): Promise<KeyInfo | null> {
  try {
    const response = await askWith(connectionTo(webApp, key), KEY_PATH);
    if (!response.ok) throw new Error(await errorIn(response));
    return keyInfoSchema.parse(await response.json());
  } catch (err) {
    if (err instanceof LoginNeededError) return null;
    throw err;
  }
}

export async function endKey(webApp: WebApp, key: string): Promise<void> {
  const response = await askWith(connectionTo(webApp, key), KEY_PATH, {
    method: "DELETE",
  });
  if (!response.ok) throw new Error(await errorIn(response));
}

const connectionTo = (webApp: WebApp, key: string) => ({
  webApp,
  key,
  keyFrom: "login" as const,
  workspaceDir: ".atelier",
});

/** Prints a code, and waits until a person typed it in the browser. Nobody else sees the key. */
export async function askForKey(
  webApp: ProvenWebApp,
  kind: "cli" | "controller",
  say: (text: string) => void,
  waiting: {
    readonly timers?: Timers;
    readonly hasStopped?: () => boolean;
  } = {},
): Promise<string> {
  const asked = askedSchema.parse(
    await (await post(webApp, ACCESS_REQUEST_PATH, { kind })).json(),
  );
  const who = kind === "controller" ? "An admin" : "The user";
  say(
    [
      `Code: ${asked.code}`,
      `${who} opens ${shownAddress(webApp.url)}${ALLOW_PAGE}, types this code, and allows the access. The code works for 10 minutes.`,
      "Waiting. Keep this command running.",
    ].join("\n"),
  );
  return waitForKey(webApp, asked, waiting);
}

async function waitForKey(
  webApp: ProvenWebApp,
  { secret, expiresAt }: Asked,
  {
    timers = TIMERS,
    hasStopped = () => false,
  }: NonNullable<Parameters<typeof askForKey>[3]>,
): Promise<string> {
  while (Date.now() < Date.parse(expiresAt) && !hasStopped()) {
    await timers.sleep(COLLECT_EVERY_MS);
    // The web app can restart meanwhile, and still knows the code after that.
    const response = await post(webApp, `${ACCESS_REQUEST_PATH}/collect`, {
      secret,
    }).catch((err) => {
      if (err instanceof RefusedByWebApp) throw err;
      return null;
    });
    if (!response) continue;
    const { key } = collectedSchema.parse(await response.json());
    if (key) return key;
  }
  throw new Error("Nobody typed the code in time. Run the command again.");
}

class RefusedByWebApp extends Error {}

const TOO_OFTEN = 429;

async function post(
  webApp: ProvenWebApp,
  path: string,
  body: object,
): Promise<Response> {
  const response = await fetch(new URL(path, webApp.url), {
    method: "POST",
    redirect: "error",
    ...directly(webApp.url),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === TOO_OFTEN) throw new Error("Asked too often.");
  if (!response.ok) throw new RefusedByWebApp(await errorIn(response));
  return response;
}

/** The password store of the system. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { withLibc } from "./libc.ts";

export interface SecretStore {
  /** Fails if this machine has no password store. */
  readonly get: (name: string) => Promise<string | null>;
  readonly set: (name: string, value: string) => Promise<void>;
  readonly delete: (name: string) => Promise<void>;
}

/** This machine has no password store. One that is there but does not open is another problem. */
export class MissingSecretStoreError extends Error {
  override readonly name = "MissingSecretStoreError";
  constructor() {
    super("This machine has no password store.");
  }
}

const SERVICE = "software-atelier";

/** What the library says if the store is not installed, and not if it is locked or broken. */
const NOT_INSTALLED =
  /org\.freedesktop\.secrets was not provided|libsecret(-1)?(\.so)?\S* (is )?(not (available|found)|cannot open)/i;

export interface SecretPlace {
  /**
   * Whether you started this program in a terminal. Otherwise an agent can have started it, and
   * chosen its variables, so they do not say where the store is.
   */
  readonly inTerminal: boolean;
  /** The folder with the message bus of the account. Only tests have another one. */
  readonly runtimeFolder?: string;
}

/** Whether somebody reads the output and can type. */
export const isInTerminal = (): boolean =>
  Boolean(process.stdin.isTTY && process.stdout.isTTY);

export function systemSecretStore(place: SecretPlace): SecretStore {
  // Older versions of Bun do not have it, although their types would say so.
  const secrets = (Bun as { secrets?: typeof Bun.secrets }).secrets;
  if (typeof secrets?.get !== "function") {
    throw new Error(
      `Bun ${Bun.version} cannot use the password store of your system. Update Bun.`,
    );
  }
  let isThere: boolean | undefined;
  const use = async <T>(fn: () => Promise<T>): Promise<T> => {
    isThere ??= process.platform !== "linux" || findBus(place);
    if (!isThere) throw new MissingSecretStoreError();
    try {
      return await fn();
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      if (NOT_INSTALLED.test(text)) throw new MissingSecretStoreError();
      throw new Error(
        `Your password store is there but does not open: ${text}. Unlock it, and try again.`,
        { cause: err },
      );
    }
  };
  return {
    get: (name) => use(() => secrets.get({ service: SERVICE, name })),
    set: (name, value) =>
      use(() => secrets.set({ service: SERVICE, name, value })),
    delete: (name) =>
      use(async () => {
        await secrets.delete({ service: SERVICE, name });
      }),
  };
}

/** Tells the library where the message bus is. False if there is none, and so no store. */
function findBus({ inTerminal, runtimeFolder }: SecretPlace): boolean {
  const folder = runtimeFolder ?? accountRuntimeFolder();
  const own = folder && join(folder, "bus");
  const given = inTerminal ? process.env.DBUS_SESSION_BUS_ADDRESS : undefined;
  const address = given || (own ? `unix:path=${own}` : undefined);
  if (!address || !canBeThere(address)) return false;
  setVariables({
    DBUS_SESSION_BUS_ADDRESS: address,
    // Without these, the library uses the store that is there, and no file.
    SECRET_BACKEND: null,
    SECRET_SERVICE_BUS_NAME: null,
  });
  return true;
}

/** An address lists places, and only one that is a file can be checked here. */
const canBeThere = (address: string): boolean =>
  address.split(";").some((place) => {
    const path = /^unix:(?:.*,)?path=([^,]+)/.exec(place)?.[1];
    return path === undefined
      ? place !== ""
      : existsSync(decodeURIComponent(path));
  });

/** Where systemd puts the files of a user who is logged in. It comes from the user id. */
export function accountRuntimeFolder(): string | null {
  const uid = process.getuid?.();
  return uid === undefined ? null : `/run/user/${uid}`;
}

/** The library reads the variables of the process itself, which `process.env` does not change. */
function setVariables(
  variables: Readonly<Record<string, string | null>>,
): void {
  const text = (value: string) => Buffer.from(`${value}\0`);
  withLibc(({ setenv, unsetenv }) => {
    for (const [name, value] of Object.entries(variables)) {
      if (value === null) unsetenv(text(name));
      else setenv(text(name), text(value), 1);
    }
  });
}

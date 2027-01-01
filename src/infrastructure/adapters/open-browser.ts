/**
 * Opens a sign-in link in your browser, for a web app that no terminal shows. Whoever started it,
 * such as an agent, must not see the link or choose the program that gets it.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { account } from "./account.ts";
import { DISK, type Disk } from "./persistence/disk.ts";
import { accountRuntimeFolder } from "./secret-store.ts";

/** Opens a file in the browser. False if this machine cannot. */
export type OpenFile = (path: string) => Promise<boolean>;

/** Not hidden, because some browsers, such as those from Snap, cannot read hidden folders. */
const FOLDER = "atelier-sign-in";
/** Where such a link can be, for those who must not read it. Null without an account. */
export const linkFolder = (): string | null => {
  const home = account()?.home;
  return home ? join(home, FOLDER) : null;
};
/** A link lasts for ten minutes. */
const TOO_OLD_MS = 10 * 60_000;
/** An opener that has not failed by then has started the browser. */
const OPENER_WAIT_MS = 4000;

export interface OpenedLink {
  /** Deletes the file with the link. */
  readonly forget: () => Promise<void>;
}

/** The link is only in a file of yours, so that no list of processes shows it. */
export async function openLinkInBrowser(
  link: string,
  {
    home = account()?.home ?? null,
    open = openWithSystem,
    disk = DISK,
  }: {
    readonly home?: string | null;
    readonly open?: OpenFile;
    readonly disk?: Disk | undefined;
  } = {},
): Promise<OpenedLink | null> {
  if (!home) return null;
  const folder = join(home, FOLDER);
  await disk.makeFolder(folder, 0o700);
  await deleteOld(folder, disk);
  const file = join(folder, `${randomBytes(12).toString("hex")}.html`);
  const forget = async () => {
    await disk.removeTree(file);
    // Another web app can have a link in it.
    await disk.removeFolder(folder).catch(() => {});
  };
  try {
    await disk.write(file, forwardTo(link), 0o600);
    if (await open(file)) return { forget };
  } catch (err) {
    await forget();
    throw err;
  }
  await forget();
  return null;
}

/** What a web app left there that did not stop by itself. */
async function deleteOld(folder: string, disk: Disk): Promise<void> {
  for (const name of await disk.list(folder)) {
    const path = join(folder, name);
    const changedAt = (await disk.changedAt(path)) ?? Date.now();
    if (Date.now() - changedAt > TOO_OLD_MS) await disk.removeTree(path);
  }
}

function forwardTo(link: string): string {
  const url = Bun.escapeHTML(link);
  return `<!doctype html>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<meta http-equiv="refresh" content="0;url=${url}">
<title>Sign in to Atelier</title>
<p><a href="${url}">Sign in to Atelier</a></p>
`;
}

/** The program that opens files, by its full path. Null if there is no screen. */
function systemOpener(): readonly string[] | null {
  if (process.platform === "darwin") return ["/usr/bin/open"];
  if (process.platform === "win32") return ["C:\\Windows\\explorer.exe"];
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return null;
  const path = ["/usr/bin/xdg-open", "/run/current-system/sw/bin/xdg-open"];
  const found = path.find((p) => existsSync(p));
  return found ? [found] : null;
}

/** Which screen and desktop you use. All other variables could choose a program or its settings. */
const FROM_OUTSIDE = [
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "XDG_CURRENT_DESKTOP",
  "XDG_SESSION_TYPE",
  "DESKTOP_SESSION",
];

/** Built from the account, so that nobody else chooses the browser that gets the link. */
export function openerEnvironment(
  outside: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const user = account();
  if (!user) return {};
  const { home, name } = user;
  const runtime = accountRuntimeFolder();
  const kept = FROM_OUTSIDE.flatMap((name) => {
    const value = outside[name];
    return value ? [[name, value]] : [];
  });
  return {
    ...Object.fromEntries(kept),
    HOME: home,
    USER: name,
    LOGNAME: name,
    PATH: "/usr/local/bin:/usr/bin:/bin:/run/current-system/sw/bin",
    XDG_DATA_DIRS: [
      join(home, ".local/share/flatpak/exports/share"),
      "/var/lib/flatpak/exports/share",
      "/usr/local/share",
      "/usr/share",
      "/var/lib/snapd/desktop",
    ].join(":"),
    ...(runtime
      ? {
          XDG_RUNTIME_DIR: runtime,
          DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(runtime, "bus")}`,
        }
      : {}),
  };
}

const openWithSystem: OpenFile = async (path) => {
  const opener = systemOpener();
  if (!opener) return false;
  const child = Bun.spawn([...opener, path], {
    cwd: "/",
    env: process.platform === "win32" ? process.env : openerEnvironment(),
    stdio: ["ignore", "ignore", "ignore"],
    detached: true,
  });
  child.unref();
  const code = await Promise.race([child.exited, Bun.sleep(OPENER_WAIT_MS)]);
  // The one of Windows ends with 1 also if it worked.
  return code === undefined || code === 0 || process.platform === "win32";
};

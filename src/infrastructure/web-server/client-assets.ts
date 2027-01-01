/** The files of the UI: those of Atelier, and the bundle of the extensions. */
import { watch } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClient } from "../adapters/build-client.ts";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import type { EventBus } from "../adapters/events/event-bus.ts";
import {
  type ExtensionBundle,
  keepExtensionBundle,
} from "../adapters/extensions/browser-bundle.ts";
import { reportExtensionFailure } from "../adapters/extensions/workspace-extensions.ts";
import { DISK, type Disk } from "../adapters/persistence/disk.ts";
import {
  hasClient,
  prebuiltAssetsDir,
  skillRoot,
} from "../adapters/prebuilt-client.ts";
import type { ClientVersion } from "../protocol/client-version.ts";
import type { ExtensionApprovals } from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import { TIMERS, type Timers } from "../shared/timers.ts";

const CLIENT_FILES = ["client.js", "client.js.map", "styles.css"] as const;
type ClientFile = (typeof CLIENT_FILES)[number];

/** The browser code of Atelier itself, which is the same for every workspace. */
export type ClientFiles = Readonly<Partial<Record<ClientFile, string>>>;

async function filesIn(dir: string, disk: Disk = DISK): Promise<ClientFiles> {
  const files: Partial<Record<ClientFile, string>> = {};
  for (const name of CLIENT_FILES) {
    const file = join(dir, name);
    if (disk.kind(file)) files[name] = await disk.read(file);
  }
  return files;
}

/** Builds in a folder of its own and keeps the result in memory. */
async function buildFiles(production: boolean): Promise<ClientFiles> {
  const dir = await mkdtemp(join(tmpdir(), "atelier-client-"));
  try {
    await buildClient({ outDir: dir, production });
    return await filesIn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** What came with the program, or a new build if there is nothing, as in a new clone. */
export async function clientFiles(
  production: boolean,
  { clientDir, disk }: Pick<Machine, "clientDir" | "disk"> = {},
): Promise<ClientFiles> {
  if (clientDir) return filesIn(clientDir, disk);
  const embedded = getEmbeddedAssets();
  if (embedded) {
    return {
      "client.js": embedded.clientJs,
      "client.js.map": embedded.clientSourceMap,
      "styles.css": embedded.stylesCss,
    };
  }
  return hasClient(prebuiltAssetsDir)
    ? filesIn(prebuiltAssetsDir)
    : buildFiles(production);
}

/** What the server gives to the browser. The first question builds it. */
export interface ClientAssets {
  readonly files: () => Promise<ClientFiles>;
  readonly extensions: () => Promise<ExtensionBundle | null>;
  /** Says which parts an open tab has to replace. Null until the first build. */
  readonly version: () => ClientVersion | null;
  /** Builds what changed. True if the browser gets something else now. */
  readonly refresh: () => Promise<boolean>;
}

export interface ClientAssetsOptions {
  readonly workspaceDir: string;
  readonly selfDev: boolean;
  /** Has the files of Atelier already. Then nothing is built, also not for extensions. */
  readonly assetsDir?: string;
  /** Where the built UI is, if it is not the one of this installation. */
  readonly clientDir?: string | undefined;
  readonly approvals: ExtensionApprovals;
}

const nameOf = (content: string | null | undefined): string =>
  content ? Bun.hash(content).toString(36) : "";

const rebuildsItself = ({ selfDev, assetsDir }: ClientAssetsOptions) =>
  selfDev && !assetsDir && !getEmbeddedAssets();

export function createClientAssets(
  options: ClientAssetsOptions,
  /** Whether the code of Atelier changed since the last build. */
  sourceChanged = () => false,
  disk: Disk = DISK,
): ClientAssets {
  const { workspaceDir, selfDev, assetsDir, clientDir, approvals } = options;
  const bundleFor = keepExtensionBundle(
    { workspaceDir, approvals, production: !selfDev },
    reportExtensionFailure,
  );
  let files: ClientFiles | undefined;
  let extensions: ExtensionBundle | null = null;
  let version: ClientVersion | null = null;

  const build = async (): Promise<boolean> => {
    if (assetsDir) {
      files ??= await filesIn(assetsDir, disk);
      return false;
    }
    if (rebuildsItself(options)) {
      if (!files || sourceChanged()) files = await buildFiles(false);
    } else {
      files ??= await clientFiles(true, { clientDir, disk });
    }
    extensions = await bundleFor(files["client.js"] ?? "");
    const next: ClientVersion = {
      code: nameOf(files["client.js"]),
      styles: nameOf(files["styles.css"]),
      extensions: nameOf(extensions?.js) + nameOf(extensions?.css),
    };
    const changed = !Bun.deepEquals(next, version);
    version = next;
    return changed;
  };

  let last: Promise<boolean> | undefined;
  const refresh = (): Promise<boolean> => {
    // One after the other. A broken edit keeps what worked, so a page survives until it is fixed.
    last = (last ?? Promise.resolve(false)).then(build).catch((err) => {
      console.error("[atelier] client build failed:", err);
      return false;
    });
    return last;
  };
  return {
    files: async () => {
      await (last ?? refresh());
      return files ?? {};
    },
    extensions: async () => {
      await (last ?? refresh());
      return extensions;
    },
    version: () => version,
    refresh,
  };
}

/** Builds again shortly after an edit, and tells the browser if something changed. */
export async function createLiveClientAssets(
  options: ClientAssetsOptions,
  events: EventBus,
  timers: Timers = TIMERS,
  disk: Disk = DISK,
): Promise<{
  readonly assets: ClientAssets;
  readonly rebuild: () => void;
  readonly close: () => void;
}> {
  // Earlier versions kept builds there. Nothing reads them any more.
  const oldBuilds = join(options.workspaceDir, ".local", "client-cache");
  await disk.removeTree(oldBuilds);
  let edited = false;
  const assets = createClientAssets(
    options,
    () => {
      const was = edited;
      edited = false;
      return was;
    },
    disk,
  );
  await assets.refresh();

  let stopWaiting = () => {};
  let closed = false;
  const rebuild = () => {
    stopWaiting();
    stopWaiting = timers.after(120, async () => {
      if (closed || !(await assets.refresh()) || closed) return;
      const clientVersion = assets.version();
      if (clientVersion)
        events.publish({ type: "client-changed", clientVersion });
    });
  };

  // Self-dev watches all of `src` because the client also uses the shared model and Playbooks.
  const sourceWatcher = rebuildsItself(options)
    ? watch(join(skillRoot, "src"), { recursive: true }, (_event, file) => {
        if (file && /\.(tsx?|css)$/.test(file) && !/\.test\.ts$/.test(file)) {
          edited = true;
          rebuild();
        }
      })
    : null;
  sourceWatcher?.on("error", (err) => {
    console.error("[atelier] automatic client rebuilds stopped:", err);
  });

  return {
    assets,
    rebuild,
    close: () => {
      closed = true;
      stopWaiting();
      sourceWatcher?.close();
    },
  };
}

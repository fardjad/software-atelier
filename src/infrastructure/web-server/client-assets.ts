import { existsSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { EventBus } from "../../application/ports/event-bus.ts";
import { buildClient } from "../adapters/build-client.ts";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import {
  buildStandaloneExtensions,
  type StandaloneExtensionBundle,
} from "../adapters/extensions/standalone-extension-builder.ts";
import { discoverWorkspaceExtensions } from "../adapters/extensions/workspace-extensions.ts";

const skillRoot = dirname(
  dirname(dirname(dirname(fileURLToPath(import.meta.url)))),
);
const selfDevAssetsDir = join(skillRoot, ".tmp");
export const prebuiltAssetsDir = join(skillRoot, "dist/client");

export function hasClient(dir: string): boolean {
  return (
    existsSync(join(dir, "client.js")) && existsSync(join(dir, "styles.css"))
  );
}

export function defaultClientAssetsDir(): string {
  return hasClient(prebuiltAssetsDir) ? prebuiltAssetsDir : selfDevAssetsDir;
}

/** What the server currently serves to the browser. Rebuilds replace the values in place. */
export interface ClientAssets {
  dir: string;
  extensions: StandaloneExtensionBundle | null;
  /** Fingerprint of a client built by this server, or null for a prebuilt one. */
  version: string | null;
}

export interface ClientAssetsOptions {
  readonly workspaceDir: string;
  readonly selfDev: boolean;
  readonly assetsDir?: string;
}

async function build(options: ClientAssetsOptions): Promise<ClientAssets> {
  const { workspaceDir, selfDev } = options;
  const embedded = getEmbeddedAssets();
  if (embedded) {
    const extensions = await buildStandaloneExtensions({
      workspaceDir,
      tailwindThemeCss: embedded.tailwindThemeCss,
      tailwindUtilitiesCss: embedded.tailwindUtilitiesCss,
      production: true,
    });
    const version = extensions
      ? String(Bun.hash(extensions.js + extensions.css))
      : null;
    return { dir: defaultClientAssetsDir(), extensions, version };
  }

  const hasExtensions =
    discoverWorkspaceExtensions(workspaceDir).clientModules.length > 0;
  if (!selfDev && !hasExtensions && hasClient(prebuiltAssetsDir)) {
    return { dir: prebuiltAssetsDir, extensions: null, version: null };
  }
  const dir = selfDev
    ? selfDevAssetsDir
    : join(workspaceDir, ".local/client-cache");
  await buildClient({ workspaceDir, outDir: dir });
  const [js, css] = await Promise.all(
    ["client.js", "styles.css"].map((name) => Bun.file(join(dir, name)).text()),
  );
  return { dir, extensions: null, version: String(Bun.hash(`${js}${css}`)) };
}

/**
 * Builds the client when the workspace or `--self-dev` needs its own build. `rebuild` waits for a
 * short pause in edits, then builds again and tells the browser to reload if the result changed.
 */
export async function createLiveClientAssets(
  options: ClientAssetsOptions,
  events: EventBus,
): Promise<{
  readonly assets: ClientAssets;
  readonly rebuild: (file: string) => void;
  readonly close: () => void;
}> {
  const assets: ClientAssets = {
    dir: options.assetsDir ?? defaultClientAssetsDir(),
    extensions: null,
    version: null,
  };
  if (options.assetsDir) {
    return { assets, rebuild: () => {}, close: () => {} };
  }

  // A broken edit keeps the last working client, so the page survives until the next save.
  const refresh = async (): Promise<boolean> => {
    try {
      const next = await build(options);
      const changed =
        next.version !== assets.version || next.dir !== assets.dir;
      Object.assign(assets, next);
      return changed;
    } catch (err) {
      console.error("[atelier] client build failed:", err);
      return false;
    }
  };
  await refresh();

  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();
  let closed = false;
  const rebuild = (file: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      queue = queue.then(async () => {
        if (closed || !(await refresh()) || closed) return;
        events.publish({
          type: "hmr-reload",
          at: new Date().toISOString(),
          file,
        });
      });
    }, 120);
  };

  // Self-dev watches all of `src` because the client also uses the shared model and Playbooks.
  const sourceWatcher =
    options.selfDev && !getEmbeddedAssets()
      ? watch(join(skillRoot, "src"), { recursive: true }, (_event, file) => {
          if (file && /\.(tsx?|css)$/.test(file) && !/\.test\.ts$/.test(file)) {
            rebuild(file);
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
      clearTimeout(timer);
      sourceWatcher?.close();
    },
  };
}

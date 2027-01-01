/**
 * The extensions of a running web app. It loads those that somebody allowed, also one that is
 * allowed later, and knows which ones wait.
 */
import { relative, sep } from "node:path";
import {
  type DiscoveredWorkspaceExtension,
  discoverWorkspaceExtensions,
} from "../adapters/extensions/discover.ts";
import {
  extensionFailureText,
  type LoadedWorkspaceExtension,
  loadExtension,
  registerExtensionPlaybooks,
} from "../adapters/extensions/workspace-extensions.ts";
import type { WaitingExtension } from "../protocol/extensions.ts";
import type { UseCases } from "../shared/atelier.ts";
import {
  type ExtensionApprovals,
  ExtensionWaitsError,
} from "../shared/extension-approvals.ts";

export class ExtensionHost {
  readonly approvals: ExtensionApprovals;
  readonly #workspaceDir: string;
  readonly #useCases: UseCases;
  /** False if the program that hosts the web app passed its own modules. */
  readonly #loadsFromDisk: boolean;
  readonly #loaded: LoadedWorkspaceExtension[];
  /** The code of each extension that was imported, or was tried to. Bun cannot load it again. */
  readonly #imported = new Map<
    string,
    {
      readonly extension: DiscoveredWorkspaceExtension;
      readonly serverDigest: string | null;
    }
  >();
  readonly #failures = new Map<string, string>();
  #waiting: readonly WaitingExtension[] = [];
  #needsRestart = false;
  #onImport: ((extension: DiscoveredWorkspaceExtension) => void) | undefined;
  /** One change at a time. */
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: {
    readonly workspaceDir: string;
    readonly useCases: UseCases;
    readonly approvals: ExtensionApprovals;
    /** Modules of the program that hosts the web app. They need no approval. */
    readonly modules?: readonly LoadedWorkspaceExtension[] | undefined;
  }) {
    this.approvals = options.approvals;
    this.#workspaceDir = options.workspaceDir;
    this.#useCases = options.useCases;
    this.#loadsFromDisk = options.modules === undefined;
    this.#loaded = [...(options.modules ?? [])];
    this.#register(this.#loaded);
  }

  get loaded(): readonly LoadedWorkspaceExtension[] {
    return this.#loaded;
  }

  /** The extensions that somebody has to allow, as of the last `refresh`. */
  get waiting(): readonly WaitingExtension[] {
    return this.#waiting;
  }

  /** Whether somebody allowed other code of an extension than the one that runs here. */
  get needsRestart(): boolean {
    return this.#needsRestart;
  }

  /** What every command says, because something that it needs can be missing. */
  readonly warnings = (): readonly string[] => [
    ...this.#failures.values(),
    ...this.#waiting.map(({ name, approval }) =>
      extensionFailureText(name, new ExtensionWaitsError(approval)),
    ),
  ];

  readonly reportFailure = (name: string, error: unknown): void => {
    const text = extensionFailureText(name, error);
    this.#failures.set(name, text);
    console.error(text);
  };

  /** Calls it for what was imported already, and before each import after that. */
  watchImports(onImport: (extension: DiscoveredWorkspaceExtension) => void) {
    for (const { extension } of this.#imported.values()) onImport(extension);
    this.#onImport = onImport;
  }

  /** Loads what is allowed and not loaded yet. Returns whether there was something. */
  load(): Promise<boolean> {
    return this.#inOrder(async () => {
      const before = this.#loaded.length;
      if (this.#loadsFromDisk) {
        for (const extension of this.#entries()) await this.#load(extension);
      }
      await this.#findWaiting();
      const added = this.#loaded.slice(before);
      this.#register(added);
      return added.length > 0;
    });
  }

  /** Looks at the files again. Returns whether other extensions wait now. */
  refresh(): Promise<boolean> {
    return this.#inOrder(() => this.#findWaiting());
  }

  async #load(extension: DiscoveredWorkspaceExtension): Promise<void> {
    const { folder, serverModule } = extension;
    if (!serverModule || this.#imported.has(folder)) return;
    try {
      const { serverDigest } = await this.approvals.require(extension);
      this.#imported.set(folder, { extension, serverDigest });
      this.#onImport?.(extension);
      const next = await loadExtension(extension, this.approvals, this.#loaded);
      if (next) this.#loaded.push(next);
    } catch (error) {
      // `waiting` has these.
      if (!(error instanceof ExtensionWaitsError)) {
        this.reportFailure(folder, error);
      }
    }
  }

  async #findWaiting(): Promise<boolean> {
    const waiting: WaitingExtension[] = [];
    let needsRestart = false;
    for (const extension of this.#entries()) {
      const found = await this.#look(extension).catch(ignoreMissing);
      if (!found) continue;
      if (found.approval === "allowed") {
        const running = this.#imported.get(extension.folder);
        needsRestart ||=
          running !== undefined &&
          running.serverDigest !== found.code.serverDigest;
        continue;
      }
      waiting.push({
        name: extension.folder,
        approval: found.approval,
        digest: found.code.digest,
        path: extension.dir,
        onServer: extension.serverModule !== null,
        inBrowser: extension.clientModule !== null,
        outside: found.outside,
      });
    }
    const changed =
      needsRestart !== this.#needsRestart ||
      JSON.stringify(waiting) !== JSON.stringify(this.#waiting);
    this.#waiting = waiting;
    this.#needsRestart = needsRestart;
    return changed;
  }

  async #look(extension: DiscoveredWorkspaceExtension) {
    const found = await this.approvals.of(extension);
    return (
      found && {
        ...found,
        outside: outsideOf(
          this.approvals.disk.realPathNow(extension.dir),
          found.code.files.keys(),
        ),
      }
    );
  }

  #entries(): readonly DiscoveredWorkspaceExtension[] {
    return discoverWorkspaceExtensions(this.#workspaceDir, this.approvals.disk)
      .entries;
  }

  #register(extensions: readonly LoadedWorkspaceExtension[]): void {
    registerExtensionPlaybooks(
      this.#useCases.loadPlaybooks,
      extensions,
      this.reportFailure,
    );
  }

  #inOrder<T>(run: () => Promise<T>): Promise<T> {
    const next = this.#last.then(run);
    this.#last = next.catch(() => {});
    return next;
  }
}

/** A file can be deleted while it is read. The web app looks again after each change. */
function ignoreMissing(err: NodeJS.ErrnoException): null {
  if (err.code !== "ENOENT") throw err;
  return null;
}

/** Names packages, and other files by their path from the folder of the extension. */
function outsideOf(folder: string, files: Iterable<string>): readonly string[] {
  const outside = new Set<string>();
  for (const file of files) {
    const parts = relative(folder, file).split(sep);
    const at = parts.lastIndexOf("node_modules");
    if (at >= 0) {
      const length = parts[at + 1]?.startsWith("@") ? 2 : 1;
      outside.add(parts.slice(at + 1, at + 1 + length).join("/"));
    } else if (parts[0] === "..") {
      outside.add(parts.join("/"));
    }
  }
  return [...outside].sort();
}

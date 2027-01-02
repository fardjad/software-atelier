import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import YAML from "yaml";
import type { KnownTools } from "../../../application/agents/index.ts";
import {
  readPersonalSettings,
  readSharedSettings,
} from "../../../application/agents/index.ts";
import type { StoredSnapshot } from "../../../application/extending/index.ts";
import type {
  InitiativeRef,
  RefusedInitiative,
} from "../../../application/workspace/index.ts";
import {
  CheckVersions,
  CORE_DATA_VERSION,
  completeLocalVersions,
  type GatePlaybook,
  InitiativeIdError,
  InitiativeNotFoundError,
  type LocalVersions,
  NoInitiativeError,
  OLDEST_DATA_VERSION,
  type StoredInitiativeVersion,
  type StoredVersions,
} from "../../../application/workspace/index.ts";
import {
  type ActiveAgents,
  type ActivityEntry,
  type ActorId,
  type ActorRef,
  authoredBy,
  bundlesFor,
  type CollectionRecord,
  type Comment,
  collectionsOf,
  computePageRevision,
  computeRecordRevision,
  type DependencyBaseline,
  deriveAddablePages,
  derivePageGrouping,
  derivePageStates,
  type ExternalAgent,
  emptyDependencyBaseline,
  entryOf,
  evaluateDependencyDrift,
  evaluateValidation,
  findLocalName,
  hasValidTime,
  type InboxEntry,
  type Initiative,
  type InitiativeSummary,
  type Iteration,
  idInLocalName,
  initiativeIdFrom,
  initiativeIdProblem,
  localNameOf,
  mergePlaybooks,
  missingPlaybook,
  normalizeEnabledPhases,
  type Page,
  type PageTemplate,
  type PageType,
  type PersonalSettings,
  type PhaseId,
  type Playbook,
  type PlaybookBundle,
  resolvePlaybook,
  roleCatalogOf,
  type SavedRoleSettings,
  type Signal,
  type StoredSignal,
  startingPage,
  storedSignal,
  timeInLocalName,
  validatorsOf,
  withTasks,
  withUnixLineEnds,
} from "../../../model/index.ts";
import type { AtelierRepository } from "../../shared/atelier-adapters.ts";
import { workspaceActivity } from "../activity-log.ts";
import { DISK, type Disk } from "./disk.ts";
import {
  deleteLocalFiles,
  type LocalPlace,
  localInitiativesPlace,
  localPath,
  namesIn,
  renameLocalFiles,
  runsPlace,
  usagePlace,
} from "./local-files.ts";
import {
  activateRecovery,
  areClaimsPaused,
  changeState,
  commitChange,
  finishUnfinishedChange,
  hasUnfinishedChange,
  isRecoveryActive,
  savedChangeWarnings,
} from "./unfinished-change.ts";
import { WorkspaceFiles } from "./workspace-files.ts";
import { WorkspaceLock } from "./workspace-lock.ts";

/** Whether everything has a version. */
function isComplete({ stored }: { readonly stored: StoredVersions }): boolean {
  const { versions } = stored.local;
  if (stored.coreDataVersion === undefined || !versions) return false;
  return stored.initiatives.every((i) => versions.initiatives[i.localName]);
}

function formatMarkdownPage(page: Page): string {
  const frontmatter = YAML.stringify({
    slug: page.slug,
    type: page.pageType,
    phase: page.phase,
    order: page.order,
    ...(page.parentSlug ? { parentSlug: page.parentSlug } : {}),
    ...(page.dependsOn && page.dependsOn.length > 0
      ? { dependsOn: [...page.dependsOn] }
      : {}),
    title: page.title,
    summary: page.summary,
    ...(page.guidance ? { guidance: page.guidance } : {}),
    updatedAt: page.updatedAt,
    ...(page.createdBy ? { createdBy: page.createdBy } : {}),
    ...(page.updatedBy ? { updatedBy: page.updatedBy } : {}),
  }).trimEnd();
  return `---\n${frontmatter}\n---\n\n${page.body.trimEnd()}\n`;
}

type Frontmatter = Partial<Page> & { readonly type?: PageType };

const MOST_FRONTMATTER = 5000;
/** By its text, because each read parses all pages, and nearly all are as they were before. */
const knownFrontmatter = new Map<string, Frontmatter>();

function parseFrontmatter(text: string): Frontmatter {
  const known = knownFrontmatter.get(text);
  if (known) return known;
  const parsed = YAML.parse(text) as Frontmatter;
  if (knownFrontmatter.size >= MOST_FRONTMATTER) knownFrontmatter.clear();
  knownFrontmatter.set(text, parsed);
  return parsed;
}

function parseMarkdownPage(
  saved: string,
  fallbackSlug: string,
  defaultPhase: PhaseId,
): Page {
  // Some programs on Windows put a mark in front of a text.
  const raw = withUnixLineEnds(saved).replace(/^\uFEFF/, "");
  const match = raw.match(/^---\n([\s\S]*?)\n---\n*([\s\S]*)$/);
  if (!match) {
    return {
      slug: fallbackSlug,
      phase: defaultPhase,
      pageType: "note",
      order: 100,
      title: fallbackSlug,
      summary: "",
      body: raw.trim(),
      updatedAt: new Date().toISOString(),
    };
  }
  const meta = parseFrontmatter(match[1] ?? "");
  return {
    slug: meta.slug ?? fallbackSlug,
    phase: meta.phase ?? defaultPhase,
    pageType: meta.type ?? "note",
    order: typeof meta.order === "number" ? meta.order : 100,
    ...(meta.parentSlug ? { parentSlug: meta.parentSlug } : {}),
    ...(Array.isArray(meta.dependsOn) && meta.dependsOn.length > 0
      ? { dependsOn: meta.dependsOn.map(String) }
      : {}),
    title: meta.title ?? fallbackSlug,
    summary: meta.summary ?? "",
    ...(meta.guidance ? { guidance: meta.guidance } : {}),
    body: (match[2] ?? "").trim(),
    updatedAt: meta.updatedAt ?? new Date().toISOString(),
    ...(meta.createdBy ? { createdBy: meta.createdBy } : {}),
    ...(meta.updatedBy ? { updatedBy: meta.updatedBy } : {}),
  };
}

const INITIATIVE_FILE = "initiative.json";
/** Its name before version 4 of the data. */
const OLD_INITIATIVE_FILE = "workspace.json";

/** What `.local/state.json` contains. */
interface LocalState {
  /** The local name of the one that is open for everybody who has not opened another one. */
  readonly openInitiative?: string;
  /** Those of people who signed in, by the id of the person. */
  readonly openInitiatives?: Readonly<Record<ActorId, string>>;
}

/** An initiative as it is in Git. The name of its folder is its id. */
type StoredInitiative = Omit<Initiative, "id">;

/** An entry in a file that all initiatives share. It has a local name instead of an id. */
type Owned<T> = Omit<T, "initiativeId"> & { readonly initiative: string };

/**
 * The slug of a page is the name of its file. Anybody who may write chooses it, so it must not
 * lead to another folder. Older workspaces can have any other character in it.
 */
function safeSlug(slug: string): string {
  if (/^\.|[/\\:\p{Cc}]/u.test(slug)) {
    throw new Error(
      `"${slug}" cannot be the slug of a page. It starts with no dot, and has no slash, backslash, or colon.`,
    );
  }
  return slug;
}

function safeRecordFilename(id: string): string {
  return `${id.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`;
}

const VALID_COLLECTION_RE = /^[a-z0-9][a-z0-9_-]*$/;

/** How often a reader tries again before it waits for the writers to finish. */
const READ_ATTEMPTS = 3;

export class FilesystemRepository implements AtelierRepository {
  readonly #dir: string;
  #bundles: readonly PlaybookBundle[];
  readonly #files: WorkspaceFiles;
  readonly #disk: Disk;
  #lock: WorkspaceLock | undefined;
  readonly #namedInitiative = new AsyncLocalStorage<string>();
  readonly #reading = new AsyncLocalStorage<{ active: boolean }>();
  readonly #versions = new CheckVersions({ store: this });

  constructor(
    workspaceDir: string,
    playbookBundles: readonly PlaybookBundle[] = [],
    /**
     * With a `commit` function, the files of each change are collected before they are saved.
     * Without this argument, that is so once recovery is active in the workspace.
     */
    files?: WorkspaceFiles,
    disk: Disk = DISK,
  ) {
    this.#dir = workspaceDir;
    this.#bundles = [...playbookBundles];
    this.#disk = disk;
    this.#files =
      files ??
      new WorkspaceFiles(
        (change) => commitChange(workspaceDir, change, disk),
        async () => isRecoveryActive(workspaceDir, disk),
        disk,
      );
  }

  setPlaybookBundles(bundles: readonly PlaybookBundle[]): void {
    this.#bundles = [...bundles];
  }

  get dir(): string {
    return this.#dir;
  }

  #initiativesDir(): string {
    return join(this.#dir, "initiatives");
  }

  #extensionsDir(): string {
    return join(this.#dir, "extensions");
  }

  #localDir(): string {
    return join(this.#dir, ".local");
  }

  #localStatePath(): string {
    return join(this.#localDir(), "state.json");
  }

  #initiativeDir(id: string): string {
    return join(this.#initiativesDir(), id);
  }

  #pagesDir(id: string): string {
    return join(this.#initiativeDir(id), "pages");
  }

  #recordsRootDir(id: string): string {
    return join(this.#initiativeDir(id), "records");
  }

  #pageFile(id: string, slug: string): string {
    return join(this.#pagesDir(id), `${safeSlug(slug)}.md`);
  }

  #collectionDir(id: string, collection: string): string {
    if (!VALID_COLLECTION_RE.test(collection)) {
      throw new Error(
        `Invalid collection name "${collection}": must match /^[a-z0-9][a-z0-9_-]*$/.`,
      );
    }
    return join(this.#recordsRootDir(id), collection);
  }

  #commentsDir(id: string): string {
    return join(this.#initiativeDir(id), "comments");
  }

  #iterationsDir(id: string): string {
    return join(this.#initiativeDir(id), "iterations");
  }

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.checkVersions();
    return this.#locked(async () => {
      await this.#activateIfUnused();
      return this.#files.collect(async () => {
        await this.#beforeWrite();
        return fn();
      });
    });
  }

  /**
   * Where nothing was ever saved on this machine, no older program can be writing, so recovery is
   * active from the start. Elsewhere, `atelier recovery activate` does this.
   */
  async #activateIfUnused(): Promise<void> {
    if (
      !this.#disk.kind(this.#localVersionsPath()) &&
      !isRecoveryActive(this.#dir, this.#disk)
    ) {
      await activateRecovery(this.#dir, this.#disk);
    }
  }

  async readTogether<T>(fn: () => Promise<T>): Promise<T> {
    // Under the lock nobody else writes, and an outer call checks already.
    if (this.#lock?.isHeld || this.#reading.getStore()?.active) return fn();
    const reader = { active: true };
    try {
      return await this.#reading.run(reader, async () => {
        for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
          const before = await changeState(this.#dir, this.#disk);
          if (before.unfinished) break;
          const read = await fn().then(
            (value) => ({ ok: true as const, value }),
            (error: unknown) => ({ ok: false as const, error }),
          );
          const after = await changeState(this.#dir, this.#disk);
          if (!after.unfinished && after.generation === before.generation) {
            if (!read.ok) throw read.error;
            return read.value;
          }
        }
        // Waits for the writer, or finishes what a crashed one left.
        return this.#locked(fn);
      });
    } finally {
      reader.active = false;
    }
  }

  areClaimsPaused(): Promise<boolean> {
    return areClaimsPaused(this.#dir, this.#disk);
  }

  afterChange(fn: () => unknown): unknown {
    return this.#files.afterChange(fn);
  }

  logActivity(entry: ActivityEntry): Promise<void> {
    return workspaceActivity(this.#dir, this.#disk).add(entry);
  }

  async #locked<T>(fn: () => Promise<T>): Promise<T> {
    await this.#ensureLocalGitignore();
    this.#lock ??= new WorkspaceLock(join(this.#localDir(), "write.lock"), {
      whenAcquired: () => finishUnfinishedChange(this.#dir, this.#disk),
      tryLock: this.#disk.tryLock,
    });
    return this.#lock.run(fn);
  }

  // --- Versions of the stored data ---

  #versionPath(): string {
    return join(this.#dir, "workspace.json");
  }

  #localVersionsPath(): string {
    return join(this.#localDir(), "versions.json");
  }

  checkVersions(): Promise<void> {
    return this.#versions.checkVersions();
  }

  async recoverVersionState(): Promise<void> {
    // The versions can be a part of the change that is not finished.
    if (!this.#lock?.isHeld && hasUnfinishedChange(this.#dir, this.#disk)) {
      await this.#locked(async () => {});
    }
  }

  async readVersionState(): Promise<{
    readonly stored: StoredVersions;
    readonly playbooks: readonly GatePlaybook[];
  }> {
    const [stored, playbooks] = await Promise.all([
      this.#storedVersions(),
      this.#gatePlaybooks(),
    ]);
    return { stored, playbooks };
  }

  readLocalVersions(): Promise<LocalVersions | null> {
    return this.#readJson(this.#localVersionsPath(), null);
  }

  /**
   * A program can run while somebody switches to another branch, so this compares the versions
   * again, and gives new data its version before anything else is saved.
   */
  async #beforeWrite(): Promise<void> {
    if (isComplete(await this.#versions.readCurrentVersions())) return;
    await this.#locked(async () => {
      const read = await this.#versions.readCurrentVersions();
      if (isComplete(read)) return;
      const { stored, playbooks } = read;
      for (const { localName } of stored.initiatives) {
        await renameLocalFiles(this.#dir, localName, this.#files);
      }
      if (stored.coreDataVersion === undefined) {
        await this.#replaceJson(this.#versionPath(), {
          coreDataVersion: CORE_DATA_VERSION,
        });
      }
      await this.#replaceJson(
        this.#localVersionsPath(),
        completeLocalVersions(stored, playbooks),
      );
    });
  }

  async #storedVersions(): Promise<StoredVersions> {
    const shared = await this.#readJson<{
      readonly coreDataVersion?: unknown;
    } | null>(this.#versionPath(), null);
    const local = await this.readLocalVersions();
    const all = await this.#findInitiatives();
    const old = await this.#findOldInitiatives();
    const found = [
      ...all.usable.map((initiative) => ({
        initiative,
        localName: localNameOf(initiative),
        name: INITIATIVE_FILE,
      })),
      ...old.map((initiative) => ({
        initiative,
        localName: hasValidTime(initiative)
          ? localNameOf(initiative)
          : initiative.id,
        name: OLD_INITIATIVE_FILE,
      })),
    ];
    // Usually everything has a version, so the rest of the data does not have to be read.
    const isKnown =
      local !== null &&
      found.every((f) =>
        findLocalName(f.localName, Object.keys(local.initiatives)),
      );
    const withData = isKnown
      ? new Set<string>()
      : await this.#initiativesWithLocalData();
    const initiatives = found.map(
      ({ initiative, localName, name }): StoredInitiativeVersion => ({
        id: initiative.id,
        localName,
        title: initiative.title,
        file: `initiatives/${initiative.id}/${name}`,
        hasOldFile: name === OLD_INITIATIVE_FILE,
        playbookId: initiative.playbookId,
        ...(typeof initiative.playbookDataVersion === "number"
          ? { playbookDataVersion: initiative.playbookDataVersion }
          : {}),
        hasLocalData:
          withData.has(initiative.id) ||
          findLocalName(localName, withData) !== undefined,
      }),
    );
    return {
      dir: this.#dir,
      ...(typeof shared?.coreDataVersion === "number"
        ? { coreDataVersion: shared.coreDataVersion }
        : {}),
      isNew:
        shared === null && initiatives.length === 0 && all.refused.length === 0,
      initiatives,
      local: {
        ...(local ? { versions: local } : {}),
        isNew: withData.size === 0,
        names: [...withData],
      },
    };
  }

  /**
   * The initiatives that `.local/` has anything about, and an empty id for data that does not say
   * where it belongs. Files that Atelier creates by itself do not count.
   */
  async #initiativesWithLocalData(): Promise<ReadonlySet<string>> {
    const inFile = <T>(path: string, fallback: T) =>
      this.#readJson(path, fallback).catch(() => fallback);
    /** The field had another name before version 4 of the data. */
    type Entry = {
      readonly initiative?: string;
      readonly initiativeId?: string;
    };
    const [folders, runs, usage, personal, signals, inbox] = await Promise.all([
      namesIn(localInitiativesPlace(this.#dir), this.#list),
      namesIn(runsPlace(this.#dir), this.#list),
      namesIn(usagePlace(this.#dir), this.#list),
      inFile<Record<string, unknown>>(this.#agentsPath("personal.json"), {}),
      inFile<Entry[]>(this.#signalsPath(), []),
      inFile<Entry[]>(this.#inboxPath(), []),
    ]);
    return new Set([
      ...folders,
      ...runs,
      ...usage,
      ...Object.keys(personal),
      ...[...signals, ...inbox].map(
        (e) => e.initiative ?? e.initiativeId ?? "",
      ),
    ]);
  }

  readonly #list = (folder: string): Promise<string[]> =>
    this.#files.list(folder);

  /** Where the data of an initiative is in one of the places in `.local/`. */
  #localPath(place: LocalPlace, localName: string): Promise<string> {
    return localPath(place, localName, this.#list);
  }

  // --- Which initiatives there are ---

  async #readFolders(file: string): Promise<readonly Initiative[]> {
    const ids = await this.#files.list(this.#initiativesDir());
    const all = await Promise.all(
      ids.map(async (id) => {
        const stored = await this.#readJson<StoredInitiative | null>(
          join(this.#initiativeDir(id), file),
          null,
        );
        return stored && { ...stored, id };
      }),
    );
    return all.filter((i) => i !== null);
  }

  /** Those from before version 4 of the data. */
  async #findOldInitiatives(): Promise<readonly Initiative[]> {
    const current = new Set(
      (await this.#readFolders(INITIATIVE_FILE)).map((i) => i.id),
    );
    return (await this.#readFolders(OLD_INITIATIVE_FILE)).filter(
      (i) => !current.has(i.id),
    );
  }

  /** All initiatives in Git, and why some of them cannot be used. */
  async #findInitiatives(): Promise<{
    readonly usable: readonly Initiative[];
    readonly refused: readonly RefusedInitiative[];
  }> {
    const usable: Initiative[] = [];
    const refused: RefusedInitiative[] = [];
    const byTime = new Map<string, Initiative[]>();
    for (const initiative of await this.#readFolders(INITIATIVE_FILE)) {
      const { id } = initiative;
      const file = `initiatives/${id}/${INITIATIVE_FILE}`;
      const problem = initiativeIdProblem(id);
      if (problem) {
        const reason = `The folder of an initiative has a name that is not valid: ${problem} Rename the folder.`;
        refused.push({ id, reason });
      } else if (!hasValidTime(initiative)) {
        const reason = `The initiative "${id}" has no valid time in \`createdAt\`. Change it in ${file}, for example to "${new Date().toISOString()}".`;
        refused.push({ id, reason });
      } else {
        const time = timeInLocalName(localNameOf(initiative)) ?? "";
        byTime.set(time, [...(byTime.get(time) ?? []), initiative]);
      }
    }
    if ([...byTime.values()].some((same) => same.length > 1)) {
      const local = await this.#readJson<LocalVersions | null>(
        this.#localVersionsPath(),
        null,
      );
      const names = Object.keys(local?.initiatives ?? {});
      for (const [time, same] of byTime) {
        if (same.length < 2) continue;
        const known = names.find((n) => timeInLocalName(n) === time);
        const first = same.find((i) => known && idInLocalName(known) === i.id);
        byTime.set(time, first ? [first] : []);
        for (const { id } of same) {
          if (id === first?.id) continue;
          const others = same.flatMap((i) => (i.id === id ? [] : `"${i.id}"`));
          const reason = `The initiative "${id}" was created at the same time as ${others.join(" and ")}, so one is a copy of the other. Give ${first ? "the copy" : "the one that is the copy"} a time of its own in initiatives/${first ? id : "<id>"}/${INITIATIVE_FILE}: change \`createdAt\`, for example to "${new Date().toISOString()}".`;
          refused.push({ id, reason });
        }
      }
    }
    usable.push(...[...byTime.values()].flat());
    usable.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { usable, refused };
  }

  /**
   * Fails if nothing may be saved in the files of an initiative on this machine, because the
   * workspace needs an upgrade or because the initiative was deleted.
   */
  checkLocalData(localName: string): Promise<void> {
    return this.#versions.checkLocalData(localName);
  }

  async listRefusedInitiatives(): Promise<readonly RefusedInitiative[]> {
    return this.readTogether(() => this.#listRefused());
  }

  async #listRefused(): Promise<readonly RefusedInitiative[]> {
    return (await this.#findInitiatives()).refused;
  }

  async findInitiative(idOrName: string): Promise<InitiativeRef | null> {
    return this.readTogether(() => this.#find(idOrName));
  }

  async #find(idOrName: string): Promise<InitiativeRef | null> {
    const { usable, refused } = await this.#findInitiatives();
    const time = timeInLocalName(idOrName);
    const found = usable.find((i) =>
      time === null
        ? i.id === idOrName
        : timeInLocalName(localNameOf(i)) === time,
    );
    if (found) return { id: found.id, localName: localNameOf(found) };
    const copy = time === null && refused.find((r) => r.id === idOrName);
    if (copy) throw new InitiativeNotFoundError(copy.id, copy.reason);
    return null;
  }

  async #require(idOrName: string): Promise<InitiativeRef> {
    const found = await this.findInitiative(idOrName);
    if (found) return found;
    const id = idInLocalName(idOrName) ?? idOrName;
    throw new InitiativeNotFoundError(id);
  }

  /** The initiative that everything reads and saves now. */
  async #here(): Promise<InitiativeRef> {
    const named = this.#namedInitiative.getStore();
    if (named !== undefined) return this.#require(named);
    const open = await this.#openInitiative();
    if (!open) throw new NoInitiativeError();
    return open;
  }

  // --- Entries of all initiatives in one file ---

  /** Those of initiatives that are not here now, for example because of another branch, stay. */
  async #readOwned<T extends { readonly initiativeId: string }>(
    path: string,
  ): Promise<{
    readonly own: readonly T[];
    readonly others: readonly Owned<T>[];
  }> {
    await this.#ensureLocalGitignore();
    const { usable } = await this.#findInitiatives();
    const ids = new Map(
      usable.map((i) => [timeInLocalName(localNameOf(i)), i.id]),
    );
    const own: T[] = [];
    const others: Owned<T>[] = [];
    for (const entry of await this.#readJson<Owned<T>[]>(path, [])) {
      const { initiative, ...rest } = entry;
      const initiativeId = ids.get(timeInLocalName(initiative));
      if (initiativeId === undefined) others.push(entry);
      else own.push({ ...rest, initiativeId } as unknown as T);
    }
    return { own, others };
  }

  async #saveOwned<T extends { readonly initiativeId: string }>(
    path: string,
    entries: readonly T[],
  ): Promise<void> {
    const { others } = await this.#readOwned<T>(path);
    const { usable } = await this.#findInitiatives();
    const names = new Map(usable.map((i) => [i.id, localNameOf(i)]));
    const owned = entries.map(({ initiativeId, ...rest }) => {
      const initiative = names.get(initiativeId);
      if (!initiative) throw new InitiativeNotFoundError(initiativeId);
      return { ...rest, initiative };
    });
    await this.#writeJson(path, [...others, ...owned]);
  }

  #signalsPath(): string {
    return join(this.#localDir(), "signals.json");
  }

  #inboxPath(): string {
    return join(this.#localDir(), "inbox.json");
  }

  /** The gate has to work even if an extension is broken, so this skips what it cannot read. */
  async #gatePlaybooks(): Promise<readonly GatePlaybook[]> {
    const declared = await this.listExtensionPlaybooks().catch(() => []);
    return [...this.#bundles.map((b) => b.manifest), ...declared];
  }

  async #readJson<T>(path: string, fallback: T): Promise<T> {
    // A change of the Git branch can remove it at any time, so there is no check before.
    const text = await this.#files
      .read(path)
      .catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return "";
        throw err;
      });
    if (!text.trim()) return fallback;
    return JSON.parse(text) as T;
  }

  async #writeJson(path: string, value: unknown): Promise<void> {
    await this.#beforeWrite();
    await this.#replaceJson(path, value);
  }

  /** Without the checks of `#writeJson`, for the versions themselves. */
  #replaceJson(path: string, value: unknown): Promise<void> {
    return this.#files.write(path, `${JSON.stringify(value, null, 2)}\n`);
  }

  async #ensureLocalGitignore(): Promise<void> {
    // The lock needs this folder, so it cannot wait until a change is saved.
    await this.#files.createNow(
      join(this.#localDir(), ".gitignore"),
      "*\n!.gitignore\n",
    );
  }

  async #readRecordDir<T>(dir: string): Promise<T[]> {
    const files = (await this.#files.list(dir)).filter((f) =>
      f.endsWith(".json"),
    );
    const out: T[] = [];
    for (const f of files) {
      const parsed = await this.#readJson<T | null>(join(dir, f), null);
      if (parsed !== null) out.push(parsed);
    }
    return out;
  }

  async listPlaybooks(): Promise<readonly Playbook[]> {
    const extPlaybooks = await this.listExtensionPlaybooks();
    const extTemplates = await this.listExtensionTemplatesByPlaybook();
    return mergePlaybooks(
      this.#bundles.map((b) => b.manifest),
      extPlaybooks,
      extTemplates,
    );
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId?: string;
    /** Without it, the id is made from the title. */
    readonly id?: string;
    readonly actor?: ActorRef;
  }): Promise<Initiative> {
    await this.#beforeWrite();
    const id = input.id ?? initiativeIdFrom(input.title);
    const problem = initiativeIdProblem(id);
    if (problem) throw new InitiativeIdError(problem);
    // Empty folders can be left over from a deletion.
    if (await this.#files.holdsFiles(this.#initiativeDir(id))) {
      throw new InitiativeIdError(
        `There is an initiative with the id "${id}" already. Choose another id.`,
      );
    }
    await this.#keepLineEnds();
    const now = await this.#unusedTime();
    const playbooks = await this.listPlaybooks();
    const playbook = resolvePlaybook(
      input.playbookId ?? this.#bundles[0]?.manifest.id ?? "default",
      playbooks,
    );
    const orderedPhaseIds = [...playbook.phases]
      .sort((a, b) => a.order - b.order)
      .map((p) => p.id);
    const defaultEnabled = playbook.phases
      .filter((p) => p.defaultEnabled)
      .map((p) => p.id);
    const enabledPhases = normalizeEnabledPhases(
      defaultEnabled.length > 0 ? defaultEnabled : orderedPhaseIds.slice(0, 2),
      orderedPhaseIds,
      playbook.requiredPhases ?? [],
    );

    const initiative: Initiative = {
      id,
      title: input.title,
      goal: input.goal,
      playbookId: playbook.id,
      playbookDataVersion: playbook.dataVersion ?? OLDEST_DATA_VERSION,
      enabledPhases,
      createdAt: now,
      updatedAt: now,
      ...authoredBy(input.actor, null),
    };

    await this.saveInitiative(initiative);

    // Auto-scaffold templates from active Playbook for enabled phases
    const enabledSet = new Set(enabledPhases);
    const starting = playbook.templates.filter(
      (tpl) => tpl.autoScaffold && enabledSet.has(tpl.defaultPhase),
    );
    const slugs = new Set(starting.map((tpl) => tpl.defaultSlug));
    for (const tpl of starting) {
      const page = startingPage(tpl, slugs, now, input.actor);
      await this.#files.write(
        this.#pageFile(id, page.slug),
        formatMarkdownPage(page),
      );
    }

    await this.openInitiative(id, input.actor?.actorId);
    return initiative;
  }

  /** With the first initiative, tells Git to leave the line ends of the workspace as they are. */
  async #keepLineEnds(): Promise<void> {
    const path = join(this.#dir, ".gitattributes");
    const { usable, refused } = await this.#findInitiatives();
    if (usable.length > 0 || refused.length > 0) return;
    if (await this.#files.exists(path)) return;
    await this.#files.write(path, "* text=auto eol=lf\n");
  }

  /** Two initiatives must not have the same one, because it identifies them on this machine. */
  async #unusedTime(): Promise<string> {
    const names = [
      ...(await this.#findInitiatives()).usable.map(localNameOf),
      ...(await this.#initiativesWithLocalData()),
    ];
    let at = Date.now();
    const isUsed = () =>
      findLocalName(
        localNameOf({ id: "x", createdAt: new Date(at).toISOString() }),
        names,
      ) !== undefined;
    while (isUsed()) at += 1;
    return new Date(at).toISOString();
  }

  async deleteInitiative(idOrName: string): Promise<void> {
    await this.#beforeWrite();
    const { id, localName } = await this.#require(idOrName);
    const isOther = (e: { readonly initiativeId: string }) =>
      e.initiativeId !== id;
    const signals = await this.listSignals();
    const own = signals.filter((s) => !isOther(s)).flatMap((s) => s.tasks);
    const [inbox, agents, savedKeys] = await Promise.all([
      this.#readOwned<InboxEntry>(this.#inboxPath()),
      this.getExternalAgents(),
      this.listSavedKeys(localName),
    ]);
    // The server never opens the password store, so the next controller removes them.
    if (savedKeys.length > 0) {
      await this.#writeJson(this.#deletedPath(), {
        ...(await this.listKeysOfDeleted()),
        [localName]: savedKeys,
      });
    }
    await this.#saveOwned(this.#inboxPath(), inbox.own.filter(isOther));
    await this.saveSignals(signals.filter(isOther));
    await this.saveExternalAgents(agents.filter(isOther));
    await this.saveActiveAgents(localName, null);
    const personal = await this.#readPersonal();
    const savedAs = findLocalName(localName, Object.keys(personal));
    if (savedAs) {
      const { [savedAs]: _own, ...others } = personal;
      await this.#writeJson(this.#agentsPath("personal.json"), others);
    }
    await deleteLocalFiles(this.#dir, localName, this.#files);
    const changes = this.#agentsPath("changes");
    for (const task of own) {
      const claim = task.claimId ? [join("claims", task.claimId)] : [];
      for (const name of [join("tasks", task.id), ...claim]) {
        await this.#files.remove(join(changes, `${name}.json`));
      }
    }
    await this.#files.removeTree(this.#initiativeDir(id));
    const versions = await this.#readJson<LocalVersions | null>(
      this.#localVersionsPath(),
      null,
    );
    if (versions) {
      const { [localName]: _gone, ...initiatives } = versions.initiatives;
      await this.#replaceJson(this.#localVersionsPath(), {
        ...versions,
        initiatives,
      });
    }
  }

  // --- Names of what the controllers saved in the password store ---

  /** What was saved for initiatives that are deleted, by local name. */
  #deletedPath(): string {
    return this.#agentsPath("deleted-initiatives.json");
  }

  listKeysOfDeleted(): Promise<Readonly<Record<string, readonly string[]>>> {
    return this.#readJson(this.#deletedPath(), {});
  }

  async forgetKeysOfDeleted(
    localName: string,
    names: readonly string[],
  ): Promise<void> {
    const { [localName]: before = [], ...others } =
      await this.listKeysOfDeleted();
    const left = before.filter((n) => !names.includes(n));
    await this.#writeJson(this.#deletedPath(), {
      ...others,
      ...(left.length > 0 ? { [localName]: left } : {}),
    });
  }

  async #savedKeysPath(localName: string): Promise<string> {
    const place = localInitiativesPlace(this.#dir);
    return join(await this.#localPath(place, localName), "saved-keys.json");
  }

  async listSavedKeys(localName: string): Promise<readonly string[]> {
    return this.#readJson(await this.#savedKeysPath(localName), []);
  }

  async saveSavedKeys(
    localName: string,
    names: readonly string[],
  ): Promise<void> {
    // After a deletion, nobody would find the list any more.
    await this.#require(localName);
    await this.#writeJson(await this.#savedKeysPath(localName), names);
  }

  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    return this.readTogether(() => this.#listUsable());
  }

  async #listUsable(): Promise<readonly InitiativeSummary[]> {
    return (await this.#findInitiatives()).usable.map((i) => ({
      id: i.id,
      title: i.title,
      goal: i.goal,
      playbookId: i.playbookId,
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
    }));
  }

  async runInInitiative<T>(idOrName: string, fn: () => Promise<T>): Promise<T> {
    const { localName } = await this.#require(idOrName);
    return this.#namedInitiative.run(localName, fn);
  }

  async currentInitiativeId(): Promise<string> {
    return (await this.#here()).id;
  }

  /** The open one can be on another branch. Then it is the first one that is here. */
  async #openInitiative(person?: ActorId): Promise<InitiativeRef | null> {
    const state = await this.#localState();
    for (const name of [
      person && entryOf(state.openInitiatives ?? {}, person),
      state.openInitiative,
    ]) {
      const open = name && (await this.findInitiative(name));
      if (open) return open;
    }
    const [first] = (await this.#findInitiatives()).usable;
    return first ? { id: first.id, localName: localNameOf(first) } : null;
  }

  #localState(): Promise<LocalState> {
    return this.#readJson<LocalState>(this.#localStatePath(), {});
  }

  /** The one of a person who signed in, or else the one that is open for everybody. */
  async getOpenInitiativeId(person?: ActorId): Promise<string | null> {
    return this.readTogether(
      async () => (await this.#openInitiative(person))?.id ?? null,
    );
  }

  async openInitiative(id: string, person?: ActorId): Promise<void> {
    await this.#beforeWrite();
    const { localName } = await this.#require(id);
    await this.#ensureLocalGitignore();
    const before = await this.#localState();
    const state: LocalState = person
      ? {
          ...before,
          openInitiatives: { ...before.openInitiatives, [person]: localName },
        }
      : { ...before, openInitiative: localName };
    await this.#writeJson(this.#localStatePath(), state);
  }

  getInitiative(): Promise<Initiative> {
    return this.readTogether(() => this.#readInitiative());
  }

  async #readInitiative(): Promise<Initiative> {
    const { id } = await this.#here();
    const stored = await this.#readJson<StoredInitiative | null>(
      join(this.#initiativeDir(id), INITIATIVE_FILE),
      null,
    );
    if (!stored) throw new InitiativeNotFoundError(id);
    return { ...stored, id };
  }

  async saveInitiative({ id, ...stored }: Initiative): Promise<void> {
    await this.#writeJson(
      join(this.#initiativeDir(id), INITIATIVE_FILE),
      stored,
    );
  }

  /**
   * Unified `.atelier/extensions/<name>/` discovery for declarative playbooks (`playbook.yaml`)
   * and split templates (`templates/*.yaml`).
   */
  async listExtensionPlaybooks(): Promise<readonly Playbook[]> {
    const root = this.#extensionsDir();
    const entries = await this.#files.list(root);
    const out: Playbook[] = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const extDir = join(root, entry);
      if (!this.#files.isFolder(extDir)) continue;

      const pbPath = join(extDir, "playbook.yaml");
      if (!(await this.#files.exists(pbPath))) continue;
      const raw = await this.#files.read(pbPath);
      const parsed = YAML.parse(raw) as Partial<Playbook> | null;
      if (!parsed || typeof parsed !== "object") continue;

      const splitTemplates = await this.#readTemplatesDir(
        join(extDir, "templates"),
      );
      const inlineTemplates = Array.isArray(parsed.templates)
        ? parsed.templates
        : [];

      out.push({
        id: parsed.id ?? entry,
        name: parsed.name ?? entry,
        description: parsed.description ?? "",
        version: parsed.version ?? "1.0.0",
        ...(parsed.dataVersion ? { dataVersion: parsed.dataVersion } : {}),
        ...(parsed.upgrades ? { upgrades: parsed.upgrades } : {}),
        ...(parsed.earlierIds ? { earlierIds: parsed.earlierIds } : {}),
        ...(parsed.extendsPlaybookId
          ? { extendsPlaybookId: parsed.extendsPlaybookId }
          : {}),
        ...(parsed.requiredPhases
          ? { requiredPhases: parsed.requiredPhases }
          : {}),
        ...(parsed.templateDependencies
          ? { templateDependencies: parsed.templateDependencies }
          : {}),
        phases: Array.isArray(parsed.phases) ? parsed.phases : [],
        templates: [...inlineTemplates, ...splitTemplates],
        ...(parsed.sidebarViews ? { sidebarViews: parsed.sidebarViews } : {}),
        ...(parsed.alignment ? { alignment: parsed.alignment } : {}),
        ...(parsed.archive ? { archive: parsed.archive } : {}),
        ...(parsed.skillFragment
          ? { skillFragment: parsed.skillFragment }
          : {}),
      });
    }

    return out;
  }

  async #readTemplatesDir(dir: string): Promise<PageTemplate[]> {
    const files = (await this.#files.list(dir)).filter(
      (f) => f.endsWith(".yaml") || f.endsWith(".yml"),
    );
    const out: PageTemplate[] = [];
    for (const f of files) {
      const raw = await this.#files.read(join(dir, f));
      const parsed = YAML.parse(raw) as PageTemplate | null;
      if (parsed && typeof parsed.id === "string") {
        out.push(parsed);
      }
    }
    return out;
  }

  async listExtensionTemplatesByPlaybook(): Promise<
    Readonly<Record<string, readonly PageTemplate[]>>
  > {
    const extPlaybooks = await this.listExtensionPlaybooks();
    const map: Record<string, PageTemplate[]> = {};
    for (const pb of extPlaybooks) {
      const target = pb.extendsPlaybookId ?? pb.id;
      const list = map[target] ?? [];
      list.push(...pb.templates.map((t) => ({ ...t, playbook: pb.id })));
      map[target] = list;
    }
    return map;
  }

  async listPages(): Promise<readonly Page[]> {
    return this.readTogether(() => this.#readPages());
  }

  async #readPages(): Promise<readonly Page[]> {
    const initiative = await this.getInitiative();
    const { id } = initiative;
    const defaultPhase = initiative.enabledPhases[0] ?? "default";
    const dir = this.#pagesDir(id);
    const files = (await this.#files.list(dir)).filter((f) =>
      f.endsWith(".md"),
    );
    const pages: Page[] = [];
    for (const f of files) {
      const raw = await this.#files.read(join(dir, f));
      const page = parseMarkdownPage(raw, f.replace(/\.md$/, ""), defaultPhase);
      pages.push({ ...page, revision: computePageRevision(page) });
    }
    return pages.sort(
      (a, b) => a.order - b.order || a.slug.localeCompare(b.slug),
    );
  }

  async savePage(page: Page): Promise<void> {
    await this.#beforeWrite();
    const { id } = await this.#here();
    await this.#files.write(
      this.#pageFile(id, page.slug),
      formatMarkdownPage(page),
    );
  }

  async deletePage(slug: string): Promise<void> {
    await this.#beforeWrite();
    const { id } = await this.#here();
    await this.#files.remove(this.#pageFile(id, slug));
  }

  async listCollectionNames(): Promise<readonly string[]> {
    const { id } = await this.#here();
    const root = this.#recordsRootDir(id);
    const entries = await this.#files.list(root);
    return entries.filter((e) => this.#files.isFolder(join(root, e)));
  }

  async listRecords(collection: string): Promise<readonly CollectionRecord[]> {
    return this.readTogether(() => this.#readRecords(collection));
  }

  async #readRecords(collection: string): Promise<readonly CollectionRecord[]> {
    const { id } = await this.#here();
    const dir = this.#collectionDir(id, collection);
    const files = (await this.#files.list(dir)).filter((f) =>
      f.endsWith(".json"),
    );
    const out: CollectionRecord[] = [];
    for (const f of files) {
      const rec = await this.#readJson<CollectionRecord | null>(
        join(dir, f),
        null,
      );
      if (rec) out.push({ ...rec, revision: computeRecordRevision(rec) });
    }
    return out;
  }

  async getRecord(
    collection: string,
    id: string,
  ): Promise<CollectionRecord | null> {
    return this.readTogether(() => this.#readRecord(collection, id));
  }

  async #readRecord(
    collection: string,
    id: string,
  ): Promise<CollectionRecord | null> {
    const { id: here } = await this.#here();
    const path = join(
      this.#collectionDir(here, collection),
      safeRecordFilename(id),
    );
    const parsed = await this.#readJson<CollectionRecord | null>(path, null);
    return parsed
      ? { ...parsed, revision: computeRecordRevision(parsed) }
      : null;
  }

  async saveRecord(
    collection: string,
    record: CollectionRecord,
  ): Promise<void> {
    const { id } = await this.#here();
    const dir = this.#collectionDir(id, collection);
    const { revision: _derived, ...stored } = record;
    await this.#writeJson(join(dir, safeRecordFilename(record.id)), {
      ...stored,
      collection,
    });
  }

  async deleteRecord(collection: string, id: string): Promise<void> {
    await this.#beforeWrite();
    const { id: here } = await this.#here();
    const path = join(
      this.#collectionDir(here, collection),
      safeRecordFilename(id),
    );
    await this.#files.remove(path);
  }

  async listComments(): Promise<readonly Comment[]> {
    return this.readTogether(() => this.#readComments());
  }

  async #readComments(): Promise<readonly Comment[]> {
    const { id } = await this.#here();
    const items = await this.#readRecordDir<Comment>(this.#commentsDir(id));
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getComment(id: string): Promise<Comment | null> {
    const { id: here } = await this.#here();
    return this.#readJson<Comment | null>(
      join(this.#commentsDir(here), safeRecordFilename(id)),
      null,
    );
  }

  async saveComment(comment: Comment): Promise<void> {
    const { id } = await this.#here();
    await this.#writeJson(
      join(this.#commentsDir(id), safeRecordFilename(comment.id)),
      comment,
    );
  }

  async deleteComment(id: string): Promise<void> {
    await this.#beforeWrite();
    const { id: here } = await this.#here();
    await this.#files.remove(
      join(this.#commentsDir(here), safeRecordFilename(id)),
    );
  }

  /** The inbox of this initiative. All of them are in one file. */
  async listInbox(): Promise<readonly InboxEntry[]> {
    return this.readTogether(() => this.#readInbox());
  }

  async #readInbox(): Promise<readonly InboxEntry[]> {
    const { id } = await this.#here();
    const { own } = await this.#readOwned<InboxEntry>(this.#inboxPath());
    return own.filter((e) => e.initiativeId === id);
  }

  /** Replaces the inbox of this initiative, and leaves those of others as they are. */
  async saveInbox(entries: readonly InboxEntry[]): Promise<void> {
    const { id } = await this.#here();
    const { own } = await this.#readOwned<InboxEntry>(this.#inboxPath());
    await this.#saveOwned(this.#inboxPath(), [
      ...entries,
      ...own.filter((e) => e.initiativeId !== id),
    ]);
  }

  async listSignals(): Promise<readonly Signal[]> {
    return this.readTogether(() => this.#readSignals());
  }

  async #readSignals(): Promise<readonly Signal[]> {
    const { own } = await this.#readOwned<StoredSignal>(this.#signalsPath());
    return own.map((signal) => withTasks(signal));
  }

  async saveSignals(signals: readonly Signal[]): Promise<void> {
    await this.#saveOwned(this.#signalsPath(), signals.map(storedSignal));
  }

  #readActive(): Promise<Record<string, ActiveAgents>> {
    return this.#readJson(this.#agentsPath("active.json"), {});
  }

  async getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    return this.readTogether(() => this.#readActiveAgents());
  }

  async #readActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    const { usable } = await this.#findInitiatives();
    const active = await this.#readActive();
    return Object.fromEntries(
      usable.flatMap((i) => {
        const name = findLocalName(localNameOf(i), Object.keys(active));
        const own = name && active[name];
        return own ? [[i.id, own]] : [];
      }),
    );
  }

  async getActiveAgentsOf(localName: string): Promise<ActiveAgents | null> {
    const active = await this.#readActive();
    const name = findLocalName(localName, Object.keys(active));
    return (name && active[name]) || null;
  }

  async saveActiveAgents(
    localName: string,
    own: ActiveAgents | null,
  ): Promise<void> {
    const active = await this.#readActive();
    const before = findLocalName(localName, Object.keys(active));
    if (before) delete active[before];
    if (own) active[localName] = own;
    await this.#writeJson(this.#agentsPath("active.json"), active);
  }

  async getExternalAgents(): Promise<readonly ExternalAgent[]> {
    return this.readTogether(() => this.#readExternalAgents());
  }

  async #readExternalAgents(): Promise<readonly ExternalAgent[]> {
    const path = this.#agentsPath("external.json");
    return (await this.#readOwned<ExternalAgent>(path)).own;
  }

  async saveExternalAgents(agents: readonly ExternalAgent[]): Promise<void> {
    await this.#saveOwned(this.#agentsPath("external.json"), agents);
  }

  /** Each role has its own file, so changes to two roles do not conflict in Git. */
  async #sharedRoleSettingsDir(): Promise<string> {
    return join(this.#initiativeDir(await this.currentInitiativeId()), "roles");
  }

  async getSharedRoleSettings(): Promise<
    Readonly<Record<string, SavedRoleSettings>>
  > {
    return this.readTogether(() => this.#readSharedRoleSettings());
  }

  async #readSharedRoleSettings(): Promise<
    Readonly<Record<string, SavedRoleSettings>>
  > {
    const dir = await this.#sharedRoleSettingsDir();
    const names = await this.#files.list(dir);
    const settings: Record<string, SavedRoleSettings> = {};
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      settings[name.slice(0, -5)] = readSharedSettings(
        await this.#readJsonOr(join(dir, name), {}),
      );
    }
    return settings;
  }

  async saveSharedRoleSettings(
    roleId: string,
    settings: SavedRoleSettings,
  ): Promise<void> {
    const path = join(await this.#sharedRoleSettingsDir(), `${roleId}.json`);
    // Keep what a newer version saved and this one does not know.
    const before = await this.#readJsonOr<object>(path, {});
    await this.#writeJson(path, { ...before, ...settings });
  }

  async getPersonalRoleSettings(): Promise<
    Readonly<Record<string, PersonalSettings>>
  > {
    return this.readTogether(() => this.#readPersonalRoleSettings());
  }

  async #readPersonalRoleSettings(): Promise<
    Readonly<Record<string, PersonalSettings>>
  > {
    const all = await this.#readPersonal();
    const { localName } = await this.#here();
    const name = findLocalName(localName, Object.keys(all));
    const own = (name && all[name]) || {};
    return Object.fromEntries(
      Object.entries(own).map(([id, data]) => [id, readPersonalSettings(data)]),
    );
  }

  async savePersonalRoleSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void> {
    await this.#changePersonal((own) => ({ ...own, [roleId]: settings }));
  }

  async renamePersonalRoleSettings(from: string, to: string): Promise<void> {
    await this.#changePersonal(({ [from]: old, ...own }) =>
      old === undefined
        ? own
        : { ...own, [to]: { ...(old as object), ...(own[to] as object) } },
    );
  }

  async #changePersonal(
    change: (own: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void> {
    const { localName } = await this.#here();
    const all = await this.#readPersonal();
    const before = findLocalName(localName, Object.keys(all)) ?? localName;
    const { [before]: own = {}, ...others } = all;
    await this.#writeJson(this.#agentsPath("personal.json"), {
      ...others,
      [localName]: change(own),
    });
  }

  #readPersonal(): Promise<Record<string, Record<string, unknown>>> {
    return this.#readJsonOr(this.#agentsPath("personal.json"), {});
  }

  async getKnownTools(): Promise<KnownTools> {
    const none: KnownTools = { skills: [], mcpTools: {}, extensions: [] };
    // An older version saved no extensions.
    return {
      ...none,
      ...(await this.#readJsonOr(this.#agentsPath("known-tools.json"), none)),
    };
  }

  async saveKnownTools(known: KnownTools): Promise<void> {
    await this.#writeJson(this.#agentsPath("known-tools.json"), known);
  }

  /** Like `#readJson`, but a file that somebody broke counts as empty. */
  async #readJsonOr<T>(path: string, fallback: T): Promise<T> {
    try {
      return await this.#readJson(path, fallback);
    } catch {
      console.error(`[atelier] ${path} is not valid JSON, so it is ignored.`);
      return fallback;
    }
  }

  /** Live updates ignore this folder, because the entry of running agents changes often. */
  #agentsPath(name: string): string {
    return join(this.#localDir(), "agents", name);
  }

  async #baselinePath(): Promise<string> {
    const { localName } = await this.#here();
    const place = localInitiativesPlace(this.#dir);
    return join(await this.#localPath(place, localName), "dependencies.json");
  }

  async getDependencyBaseline(): Promise<DependencyBaseline> {
    return this.#readJson<DependencyBaseline>(
      await this.#baselinePath(),
      emptyDependencyBaseline(),
    );
  }

  async saveDependencyBaseline(baseline: DependencyBaseline): Promise<void> {
    await this.#ensureLocalGitignore();
    await this.#writeJson(await this.#baselinePath(), baseline);
  }

  async listIterations(): Promise<readonly Iteration[]> {
    return this.readTogether(() => this.#readIterations());
  }

  async #readIterations(): Promise<readonly Iteration[]> {
    const { id } = await this.#here();
    const raw = await this.#readRecordDir<Iteration>(this.#iterationsDir(id));
    return raw.sort((a, b) => a.number - b.number);
  }

  async saveIteration(iteration: Iteration): Promise<void> {
    const { id } = await this.#here();
    await this.#writeJson(
      join(this.#iterationsDir(id), safeRecordFilename(iteration.id)),
      iteration,
    );
  }

  async deleteIteration(iterationId: string): Promise<void> {
    await this.#beforeWrite();
    const { id } = await this.#here();
    await this.#files.remove(
      join(this.#iterationsDir(id), safeRecordFilename(iterationId)),
    );
  }

  getSnapshot(): Promise<StoredSnapshot> {
    return this.readTogether(() => this.#readSnapshot());
  }

  async #readSnapshot(): Promise<StoredSnapshot> {
    await this.checkVersions();
    // Fails if there is none, before anything else is read.
    await this.#here();
    const [
      initiatives,
      refusedInitiatives,
      initiative,
      playbooks,
      pages,
      comments,
      inbox,
      allSignals,
      baseline,
      iterations,
      diskCollections,
      workspaceWarnings,
    ] = await Promise.all([
      this.listInitiatives(),
      this.listRefusedInitiatives(),
      this.getInitiative(),
      this.listPlaybooks(),
      this.listPages(),
      this.listComments(),
      this.listInbox(),
      this.listSignals(),
      this.getDependencyBaseline(),
      this.listIterations(),
      this.listCollectionNames(),
      savedChangeWarnings(this.#dir, this.#disk),
    ]);

    const signals = allSignals.filter((s) => s.initiativeId === initiative.id);
    const playbook = resolvePlaybook(initiative.playbookId, playbooks);
    const activeBundle = this.#bundles.find(
      (b) => b.manifest.id === playbook.id,
    );
    const collectionSpecs = collectionsOf(this.#bundles, playbook.id);

    const allCollectionIds = new Set<string>([
      ...collectionSpecs.map((c) => c.id),
      ...diskCollections,
    ]);
    const recordsMap: Record<string, readonly CollectionRecord[]> = {};
    for (const colId of allCollectionIds) {
      recordsMap[colId] = await this.listRecords(colId);
    }

    const alignmentPolicy = activeBundle?.alignment ?? playbook.alignment;
    const drift = evaluateDependencyDrift(
      {
        pages,
        records: recordsMap,
        iterations,
        collections: collectionSpecs,
        templates: playbook.templates,
        playbook,
        ...(alignmentPolicy ? { alignmentPolicy } : {}),
      },
      baseline,
    );

    const evalContext = {
      pages,
      drift,
      records: recordsMap,
      iterations,
      playbook,
    };
    const pageStates = derivePageStates({
      ...evalContext,
      ...(alignmentPolicy ? { alignmentPolicy } : {}),
    });

    const validation = evaluateValidation({
      ...missingPlaybook(initiative, playbook),
      workspaceWarnings,
      pages,
      templates: playbook.templates,
      playbook,
      records: recordsMap,
      collections: collectionSpecs,
      comments,
      iterations,
      playbookValidators: validatorsOf(this.#bundles, playbook.id),
      roles: roleCatalogOf(this.#bundles, playbook.id),
    });

    const ownerOf = (collection: string) => {
      const from = bundlesFor(this.#bundles, playbook.id).find((b) =>
        b.collections.some((c) => c.id === collection),
      );
      return from ? { playbook: from.manifest.id } : {};
    };
    const collectionsMeta = collectionSpecs.map((spec) => ({
      id: spec.id,
      label: spec.label,
      cardinality: spec.cardinality,
      ...ownerOf(spec.id),
      ...(spec.phase ? { phase: spec.phase } : {}),
      count: (recordsMap[spec.id] ?? []).length,
    }));

    return {
      initiative,
      initiatives,
      refusedInitiatives,
      playbooks,
      playbook,
      templates: playbook.templates,
      pages,
      records: recordsMap,
      collections: collectionsMeta,
      comments,
      inbox,
      signals,
      drift,
      pageStates,
      pageGrouping: derivePageGrouping(alignmentPolicy, evalContext),
      addablePages: deriveAddablePages(
        alignmentPolicy,
        evalContext,
        pageStates,
      ),
      iterations,
      validation,
    };
  }
}

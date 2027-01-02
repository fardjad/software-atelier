import type { InitiativeSnapshot } from "../../application/index.ts";
import type {
  DeletedPages,
  RefusedInitiative,
  Unarchived,
  UnarchivePreview,
} from "../../application/workspace/index.ts";
import type {
  CollectionRecord,
  Comment,
  CommentContext,
  CommentTarget,
  DocsExplorerReport,
  Iteration,
  Lists,
  Page,
  PageType,
  PersonalSettings,
  PhaseId,
  RoleSettings,
  SearchHit,
  SearchRecordKind,
  SearchResultGroup,
  SignalAction,
  ValidationReport,
} from "../../model/index.ts";
import {
  findLocalName,
  type Initiative,
  type InitiativeSummary,
  localNameOf,
  type Playbook,
} from "../../model/index.ts";
import type { Entry } from "../protocol/agents.ts";
import {
  applyChange,
  type Change,
  HAS_VERSION,
  IS_CHANGE,
  keepSame,
  VERSION,
} from "../protocol/changes.ts";
import {
  EXTENSIONS_PATH,
  type ExtensionsAnswer,
  type WaitingExtension,
} from "../protocol/extensions.ts";
import type { CommandSystem } from "../shared/shell-quote.ts";
import { currentAddress } from "./browser-address.ts";
import { renameDrafts } from "./drafts.ts";
import {
  getShownInitiative,
  initiativeUrl,
  setShownInitiative,
  showNamedInitiative,
} from "./shown-initiative.ts";

export interface ClientSnapshot extends InitiativeSnapshot {
  readonly selfDev: boolean;
  /** The folder of the workspace on this machine. */
  readonly workspaceDir?: string;
  /** Of the machine where that folder is. */
  readonly system?: CommandSystem;
  /** Where other machines reach the server, if they do. */
  readonly publicAddress?: string;
}

interface StaticAtelierPayload {
  readonly readOnly: boolean;
  readonly snapshot?: ClientSnapshot;
  readonly docs?: DocsExplorerReport;
  readonly defaultInitiativeId?: string;
}

function getStaticPayload(): StaticAtelierPayload | null {
  if (!("__ATELIER_STATIC__" in globalThis)) return null;
  const raw: unknown = Reflect.get(globalThis, "__ATELIER_STATIC__");
  if (raw && typeof raw === "object") {
    return raw as StaticAtelierPayload;
  }
  return null;
}

export function isStaticReadOnlyMode(): boolean {
  return getStaticPayload() !== null;
}

/** The page or record changed after it was loaded, so the save was rejected. */
export class RevisionConflict extends Error {
  /** Stored revision, or null when the item was deleted. */
  readonly currentRevision: string | null;

  constructor(detail: string) {
    super("This was changed by someone else. Your version was not saved.");
    this.name = "RevisionConflict";
    let current: unknown = null;
    try {
      current = (JSON.parse(detail) as { currentRevision?: unknown })
        .currentRevision;
    } catch {
      // Not a JSON body; treat the current revision as unknown.
    }
    this.currentRevision = typeof current === "string" ? current : null;
  }
}

/** The data of the workspace is older or newer than what this version of Atelier works with. */
export class VersionsDiffer extends Error {
  /** For a coding agent. Missing if Atelier itself has to be updated. */
  readonly prompt: string | undefined;

  constructor(headline: string, prompt?: string) {
    super(headline);
    this.name = "VersionsDiffer";
    this.prompt = prompt;
  }
}

/** There is no initiative to show. */
export class NoInitiative extends Error {}
/** The initiative was deleted, is on another branch, or was never there. */
export class InitiativeNotFound extends Error {}
/** The id for a new initiative is taken or not valid. */
class IdProblem extends Error {}

/** What the server says about a request that failed. */
function problemIn(detail: string): Error | null {
  try {
    const body = JSON.parse(detail) as {
      readonly error?: string;
      readonly versionsDiffer?: boolean;
      readonly prompt?: string;
      readonly noInitiative?: boolean;
      readonly initiativeNotFound?: boolean;
      readonly idProblem?: boolean;
    };
    const { error = "" } = body;
    if (body.versionsDiffer) return new VersionsDiffer(error, body.prompt);
    if (body.noInitiative) return new NoInitiative(error);
    if (body.initiativeNotFound) return new InitiativeNotFound(error);
    return body.idProblem ? new IdProblem(error) : null;
  } catch {
    return null;
  }
}

/** Why the server refuses something, in its own words. */
function refusalIn(detail: string): string | null {
  try {
    const { error } = JSON.parse(detail) as { readonly error?: unknown };
    return typeof error === "string" ? error : null;
  } catch {
    return null;
  }
}

async function requestJson(url: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  if (isStaticReadOnlyMode() && method !== "GET") {
    throw new Error("This Atelier site is published in read-only mode.");
  }
  const res = await fetch(url, init);
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    if (res.status === 409) throw new RevisionConflict(detail);
    const problem = problemIn(detail);
    if (problem) throw problem;
    throw new Error(
      refusalIn(detail) ??
        `Request failed (${res.status}): ${detail || res.statusText}`,
    );
  }
  return res;
}

/** The last state of each address, as the server and this tab both know it. */
const states = new Map<
  string,
  { readonly version: string; readonly state: unknown }
>();

/**
 * Loads only what is different since the last time. What did not change is the same object as
 * before, so if nothing did, neither does the result.
 */
async function requestState<T>(url: string): Promise<T> {
  const last = states.get(url);
  const answer = await requestJson(url, {
    cache: "no-store",
    ...(last ? { headers: { [HAS_VERSION]: last.version } } : {}),
  });
  const body: unknown = await answer.json();
  const state =
    last && answer.headers.has(IS_CHANGE)
      ? applyChange(last.state, body as Change | null)
      : keepSame(last?.state, body);
  const version = answer.headers.get(VERSION);
  if (version) states.set(url, { version, state });
  return state as T;
}

async function showOpenInitiative(): Promise<void> {
  const { initiatives, openInitiativeId } = await fetchInitiatives();
  const open = initiatives.find((i) => i.id === openInitiativeId);
  setShownInitiative(open ? localNameOf(open) : null);
  if (!open) throw new NoInitiative("This workspace has no initiative yet.");
}

/**
 * Without the id of an initiative, it is the one that this tab showed last, or the open one.
 * With an id, it is that one or an error, and never another one.
 */
export async function fetchSnapshot(id?: string): Promise<ClientSnapshot> {
  const staticPayload = getStaticPayload();
  if (staticPayload?.snapshot) {
    const { snapshot } = staticPayload;
    if (id && id !== snapshot.initiative.id) {
      throw new InitiativeNotFound(
        `This website only shows the initiative "${snapshot.initiative.title}".`,
      );
    }
    setShownInitiative(localNameOf(snapshot.initiative));
    return snapshot;
  }
  if (id) showNamedInitiative(id);
  else if (!getShownInitiative()) await showOpenInitiative();
  const load = () => requestState<ClientSnapshot>(initiativeUrl());
  let requested = getShownInitiative();
  const snapshot = await load().catch(async (err: unknown) => {
    // The one that this tab showed is not there any more, or it is on another branch.
    if (!(err instanceof InitiativeNotFound) || requested === id) throw err;
    if (getShownInitiative() === requested) {
      if (id) setShownInitiative(id);
      else await showOpenInitiative();
    }
    requested = getShownInitiative();
    return load();
  });
  const name = localNameOf(snapshot.initiative);
  // The user can have switched while this was loading.
  if (requested && requested !== name && getShownInitiative() === requested) {
    // It has another id now, for example because somebody changed it in Git.
    if (findLocalName(name, [requested])) renameDrafts(requested, name);
    setShownInitiative(name);
  }
  return snapshot;
}

interface Preloaded {
  readonly snapshot: ClientSnapshot;
  readonly docs: DocsExplorerReport | null;
}

let preloaded: Preloaded | null = null;

/** Loads what the first screen needs. If that fails, the app tries again and says why. */
export async function preloadWorkspace(): Promise<void> {
  try {
    const [snapshot, docs] = await Promise.all([
      fetchSnapshot(currentAddress()?.initiative),
      fetchDocsExplorer().catch(() => null),
    ]);
    preloaded = { snapshot, docs };
  } catch {
    preloaded = null;
  }
}

/** Only the first screen gets it. */
export function takePreloaded(): Preloaded | null {
  const first = preloaded;
  preloaded = null;
  return first;
}

/** Works without an initiative too. */
export async function fetchInitiatives(): Promise<{
  readonly openInitiativeId: string | null;
  readonly initiatives: readonly InitiativeSummary[];
  readonly refusedInitiatives: readonly RefusedInitiative[];
  readonly playbooks: readonly Playbook[];
}> {
  const res = await requestJson("/api/initiatives", { cache: "no-store" });
  return res.json();
}

/** Which extensions somebody has to allow. */
export async function fetchExtensions(): Promise<ExtensionsAnswer> {
  const res = await requestJson(EXTENSIONS_PATH, { cache: "no-store" });
  return res.json();
}

export async function allowExtension({
  name,
  digest,
}: WaitingExtension): Promise<void> {
  await requestJson(`${EXTENSIONS_PATH}/${encodeURIComponent(name)}/allow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ digest }),
  });
}

export async function fetchValidation(): Promise<ValidationReport> {
  if (isStaticReadOnlyMode()) {
    const snap = await fetchSnapshot();
    return snap.validation;
  }
  const res = await requestJson(initiativeUrl("/validation"), {
    cache: "no-store",
  });
  return (await res.json()) as ValidationReport;
}

export async function fetchDocsExplorer(): Promise<DocsExplorerReport> {
  const staticPayload = getStaticPayload();
  if (staticPayload?.docs) return staticPayload.docs;
  return requestState<DocsExplorerReport>("/api/docs");
}

export async function searchInitiative(input: {
  readonly query: string;
  readonly scope?: "all" | "docs" | "workspace";
  readonly path?: string;
  readonly phase?: PhaseId;
  readonly page?: string;
  readonly tree?: string;
  readonly collection?: string;
  readonly kinds?: readonly SearchRecordKind[];
  readonly limit?: number;
}): Promise<{
  readonly query: string;
  readonly hits: readonly SearchHit[];
  readonly groups: readonly SearchResultGroup[];
}> {
  const params = new URLSearchParams();
  params.set("q", input.query);
  if (input.scope) params.set("scope", input.scope);
  if (input.path) params.set("path", input.path);
  if (input.phase) params.set("phase", input.phase);
  if (input.page) params.set("page", input.page);
  if (input.tree) params.set("tree", input.tree);
  if (input.collection) params.set("collection", input.collection);
  if (input.kinds && input.kinds.length > 0) {
    params.set("kinds", input.kinds.join(","));
  }
  if (input.limit !== undefined) params.set("limit", String(input.limit));
  const res = await requestJson(initiativeUrl(`/search?${params.toString()}`), {
    cache: "no-store",
  });
  return (await res.json()) as {
    readonly query: string;
    readonly hits: readonly SearchHit[];
    readonly groups: readonly SearchResultGroup[];
  };
}

export async function patchInitiative(patch: {
  readonly title?: string;
  readonly goal?: string;
  readonly enabledPhases?: readonly PhaseId[];
  readonly agentLimitPerDay?: number | null;
}): Promise<void> {
  await requestJson(initiativeUrl(), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

const roleUrl = (roleId: string, path: string) =>
  initiativeUrl(`/roles/${encodeURIComponent(roleId)}/${path}`);

const jsonBody = (method: string, body: object) => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** `seen` are the lists that you changed. Null goes back to what the Playbook names. */
export async function changeRoleLists(
  roleId: string,
  seen: Lists,
  next: Lists | null,
): Promise<void> {
  await requestJson(
    roleUrl(roleId, "permissions"),
    jsonBody("PUT", { seen, next }),
  );
}

/** `seen` is what you were shown, because the file can have changed since then. */
export async function allowRole(
  roleId: string,
  seen: readonly string[],
): Promise<void> {
  await requestJson(roleUrl(roleId, "allow"), jsonBody("POST", { seen }));
}

/** Saves what changed. The tools of a role need `write`, and everything else needs an admin. */
export async function saveRoleSettings(
  roleId: string,
  before: SavedRoleSettings,
  after: SavedRoleSettings,
): Promise<void> {
  const put = async (
    part: "tools" | "settings",
    of: (settings: SavedRoleSettings) => unknown,
  ) => {
    const body = JSON.stringify(of(after));
    if (body === JSON.stringify(of(before))) return;
    await requestJson(
      initiativeUrl(`/roles/${encodeURIComponent(roleId)}/${part}`),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
      },
    );
  };
  // The settings are checked more, so nothing is saved if one of them is wrong.
  await put("settings", ({ shared, personal }) => {
    const { skillsOff: _skills, mcpTools: _mcp, ...others } = shared;
    const { extensionsOn: _extensions, ...own } = personal;
    return { shared: others, personal: own };
  });
  await put("tools", ({ shared, personal }) => ({
    skillsOff: shared.skillsOff,
    mcpTools: shared.mcpTools,
    extensionsOn: personal.extensionsOn ?? [],
  }));
}

export interface SavedRoleSettings {
  readonly shared: RoleSettings;
  readonly personal: PersonalSettings;
}

/** What an agent did for a group of tasks. Null if there is no record of it. */
export async function readAgentRecord(
  groupId: string,
): Promise<readonly Entry[] | null> {
  const response = await requestJson(
    initiativeUrl(`/agents/record/${encodeURIComponent(groupId)}`),
  );
  const { entries } = (await response.json()) as {
    readonly entries: readonly Entry[] | null;
  };
  return entries;
}

export async function createInitiative(input: {
  readonly title: string;
  readonly id: string;
  readonly goal?: string;
  readonly playbookId?: string;
}): Promise<void> {
  const res = await requestJson("/api/initiatives", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  setShownInitiative(localNameOf((await res.json()) as Initiative));
}

export async function openInitiative(
  initiative: Pick<Initiative, "id" | "createdAt">,
): Promise<void> {
  const id = encodeURIComponent(initiative.id);
  await requestJson(`/api/initiatives/${id}/open`, { method: "POST" });
  setShownInitiative(localNameOf(initiative));
}

export async function deleteInitiative(id: string): Promise<void> {
  await requestJson(`/api/initiatives/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function savePage(input: {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly pageType?: PageType;
  readonly order?: number;
  readonly parentSlug?: string | null;
  readonly dependsOn?: readonly string[];
  readonly title: string;
  readonly summary: string;
  readonly guidance?: string;
  readonly body: string;
  /** Reject the save with `RevisionConflict` unless this is still the stored revision. */
  readonly ifRevision?: string;
}): Promise<Page> {
  const { ifRevision, ...page } = input;
  const res = await requestJson(initiativeUrl("/pages"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(ifRevision ? { "If-Match": ifRevision } : {}),
    },
    body: JSON.stringify(page),
  });
  return (await res.json()) as Page;
}

export async function movePage(input: {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly parentSlug?: string | null;
  readonly order?: number;
}): Promise<Page> {
  const res = await requestJson(
    initiativeUrl(`/pages/${encodeURIComponent(input.slug)}/move`),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phase: input.phase,
        ...(input.parentSlug !== undefined
          ? { parentSlug: input.parentSlug }
          : {}),
        ...(input.order !== undefined ? { order: input.order } : {}),
      }),
    },
  );
  return (await res.json()) as Page;
}

const askToDelete = async (
  path: string,
  input: ToDelete,
): Promise<DeletedPages> => {
  const res = await requestJson(initiativeUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as DeletedPages;
};

export interface ToDelete {
  readonly pages: readonly string[];
  /** Whether the pages that belong together with them go too. */
  readonly withGroups?: boolean;
  /** The `revision` of the preview that somebody saw. */
  readonly ifRevision?: string;
}

/** Deletes pages for good, with what only belongs to them. */
export const deletePages = (input: ToDelete): Promise<DeletedPages> =>
  askToDelete("/delete-pages", input);

/** What that would do. Fails if something is in the way, and says what. */
export const previewDeletePages = (input: ToDelete): Promise<DeletedPages> =>
  askToDelete("/delete-pages/preview", input);

// --- What a Playbook or an extension brings ---

/** A Playbook, or an extension without a Playbook of its own. */
export type Contributor =
  { readonly playbook: string } | { readonly extension: string };

/** The address of a route of a Playbook or an extension, in the initiative that this tab shows. */
export function contributorUrl(of: Contributor, path = ""): string {
  const place =
    "playbook" in of
      ? `playbooks/${of.playbook}`
      : `extensions/${of.extension}`;
  const rest = path.replace(/^\/+/, "");
  return initiativeUrl(`/${place}${rest ? `/${rest}` : ""}`);
}

const recordsUrl = (of: Contributor, collection: string, id?: string) =>
  contributorUrl(
    of,
    `records/${encodeURIComponent(collection)}${id ? `/${encodeURIComponent(id)}` : ""}`,
  );

export async function listRecords(
  of: Contributor,
  collection: string,
  phase?: PhaseId,
): Promise<readonly CollectionRecord[]> {
  const query = phase ? `?phase=${encodeURIComponent(phase)}` : "";
  const res = await requestJson(`${recordsUrl(of, collection)}${query}`, {
    cache: "no-store",
  });
  const body = (await res.json()) as {
    readonly records: readonly CollectionRecord[];
  };
  return body.records;
}

export async function upsertRecord(
  of: Contributor,
  collection: string,
  data: Readonly<Record<string, unknown>>,
  id?: string,
): Promise<CollectionRecord> {
  const res = await requestJson(recordsUrl(of, collection, id), {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(id ? { id } : {}), data }),
  });
  return (await res.json()) as CollectionRecord;
}

export async function deleteRecord(
  of: Contributor,
  collection: string,
  id: string,
): Promise<void> {
  await requestJson(recordsUrl(of, collection, id), { method: "DELETE" });
}

// --- Core Comments, Signals, Inbox, Drift, Iterations ---

export async function addComment(input: {
  readonly phase: PhaseId;
  readonly target: CommentTarget;
  readonly body: string;
  readonly status?: Comment["status"];
  readonly context?: CommentContext;
  readonly agent?: string;
}): Promise<Comment> {
  const res = await requestJson(initiativeUrl("/comments"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as Comment;
}

export async function postComment(input: {
  readonly phase: PhaseId;
  readonly target: CommentTarget;
  readonly body: string;
  readonly mode?: "queue" | "send-now";
  readonly immediate?: boolean;
  readonly signalTarget?: "workspace" | "self-dev";
  readonly context?: CommentContext;
  readonly agent?: string;
}): Promise<Comment> {
  const saved = await addComment({
    phase: input.phase,
    target: input.target,
    body: input.body,
    status: "queued",
    ...(input.context ? { context: input.context } : {}),
    ...(input.agent ? { agent: input.agent } : {}),
  });
  if (input.mode === "send-now" || input.immediate) {
    await sendQueuedComments(
      input.signalTarget ?? (input.context?.selfDev ? "self-dev" : "workspace"),
    );
  }
  return saved;
}

/**
 * Adds a comment to the thread of another one, and sends it if you may send work. An empty `agent`
 * means Auto.
 */
export async function replyToComment(
  id: string,
  body: string,
  agent: string,
  maySend: boolean,
): Promise<void> {
  const response = await requestJson(
    initiativeUrl(`/comments/${encodeURIComponent(id)}/reply`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, ...(agent ? { agent } : {}) }),
    },
  );
  if (!maySend) return;
  const reply = (await response.json()) as Comment;
  await sendQueuedComments(reply.context?.selfDev ? "self-dev" : "workspace");
}

/** Withdraws work that no agent has started. */
export async function cancelSignal(id: string, taskId?: string): Promise<void> {
  await requestJson(
    initiativeUrl(`/signals/${encodeURIComponent(id)}/cancel`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(taskId ? { taskId } : {}),
    },
  );
}

/** Returns a claimed signal to the queue and invalidates the current agent's claim. */
export async function releaseSignal(id: string): Promise<void> {
  await requestJson(
    initiativeUrl(`/signals/${encodeURIComponent(id)}/release`),
    {
      method: "POST",
    },
  );
}

/** Offers failed or skipped work to an agent again. */
export async function sendTasksAgain(
  signalId: string,
  taskIds: readonly string[],
  agent?: string,
): Promise<void> {
  await requestJson(
    initiativeUrl(`/signals/${encodeURIComponent(signalId)}/send-again`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskIds, agent }),
    },
  );
}

/** Sends work whose sender may not send it any more. It is then from whoever sends it now. */
export async function sendWaitingTasks(
  signalId: string,
  taskIds: readonly string[],
): Promise<void> {
  await requestJson(
    initiativeUrl(`/signals/${encodeURIComponent(signalId)}/send-waiting`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskIds }),
    },
  );
}

/** Gives a task that nobody started yet to another agent. An empty `agent` means Auto. */
export async function chooseTaskAgent(
  signalId: string,
  taskId: string,
  agent: string,
): Promise<void> {
  await requestJson(
    initiativeUrl(`/signals/${encodeURIComponent(signalId)}/agent`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskId, agent }),
    },
  );
}

/** An empty list of roles means all of them. */
export async function changeExternalAgent(
  id: string,
  profile: {
    readonly name: string;
    readonly roles: readonly string[];
    readonly shared: boolean;
  },
): Promise<void> {
  await requestJson(
    initiativeUrl(`/external-agents/${encodeURIComponent(id)}`),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    },
  );
}

export async function forgetExternalAgent(id: string): Promise<void> {
  await requestJson(
    initiativeUrl(`/external-agents/${encodeURIComponent(id)}`),
    {
      method: "DELETE",
    },
  );
}

export async function sendCommentAgain(
  id: string,
  agent?: string,
): Promise<void> {
  await requestJson(
    initiativeUrl(`/comments/${encodeURIComponent(id)}/send-again`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent }),
    },
  );
}

export async function updateComment(
  id: string,
  patch: {
    readonly body?: string;
    readonly status?: Comment["status"];
    readonly resolutionNote?: string;
  },
): Promise<Comment> {
  const res = await requestJson(
    initiativeUrl(`/comments/${encodeURIComponent(id)}`),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    },
  );
  return (await res.json()) as Comment;
}

export async function deleteComment(id: string): Promise<void> {
  await requestJson(initiativeUrl(`/comments/${encodeURIComponent(id)}`), {
    method: "DELETE",
  });
}

/** Sends the comments that you wrote, or those that you read, with the words that you saw. */
export async function sendQueuedComments(
  signalTarget: "workspace" | "self-dev" = "workspace",
  read?: readonly Pick<Comment, "id" | "body">[],
): Promise<void> {
  await requestJson(initiativeUrl("/comments/send"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signalTarget, read }),
  });
}

export async function emitSignal(input: {
  readonly signalTarget?: "workspace" | "self-dev";
  readonly tasks: readonly {
    readonly action: SignalAction;
    readonly phase?: PhaseId;
    readonly target?: CommentTarget;
    readonly message: string;
    /** The agent that the user chose. Leave it out for Auto. */
    readonly chosenAgent?: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
  }[];
}): Promise<void> {
  await requestJson(initiativeUrl("/signals"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function markInboxRead(id?: string): Promise<void> {
  await requestJson(initiativeUrl("/inbox/read"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(id ? { id } : {}) }),
  });
}

export async function deleteInboxItem(id: string): Promise<void> {
  await requestJson(initiativeUrl(`/inbox/${encodeURIComponent(id)}`), {
    method: "DELETE",
  });
}

export async function clearInbox(): Promise<void> {
  await requestJson(initiativeUrl("/inbox"), {
    method: "DELETE",
  });
}

export async function reconcileArtifacts(
  ids?: readonly string[],
): Promise<void> {
  await requestJson(initiativeUrl("/reconcile"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(ids ? { ids } : {}) }),
  });
}

/** Moves pages into a new iteration. Without `pages`, everything that is settled goes. */
export async function archivePages(input: {
  readonly pages?: readonly string[];
  readonly summary?: string;
  /** For each page that is not ready, why it is archived anyway. */
  readonly reasons?: Readonly<Record<string, string>>;
}): Promise<Iteration> {
  const res = await requestJson(initiativeUrl("/archive"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as Iteration;
}

/** Archived pages, or everything in an iteration. Pages that belong together come back together. */
export type ToUnarchive =
  { readonly pages: readonly string[] } | { readonly iteration: string };

/** Brings pages back into their phases. */
export async function unarchivePages(input: ToUnarchive): Promise<Unarchived> {
  const res = await requestJson(initiativeUrl("/unarchive"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as Unarchived;
}

/** What would come back. Fails if something is in the way, and says what. */
export async function previewUnarchive(
  input: ToUnarchive,
): Promise<UnarchivePreview> {
  const res = await requestJson(initiativeUrl("/unarchive/preview"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as UnarchivePreview;
}

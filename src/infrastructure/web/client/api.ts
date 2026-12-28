import type { WorkspaceSnapshot } from "../../../application/ports/workspace-repository.ts";
import type {
  ArchivedIteration,
  CollectionRecord,
  Comment,
  CommentContext,
  CommentTarget,
  DocsExplorerReport,
  DocumentType,
  EvaluatedImpactReport,
  ImpactVerdict,
  PageDocument,
  PersonalSettings,
  PhaseId,
  RecordedImpactMeasure,
  RoleSettings,
  SearchHit,
  SearchRecordKind,
  SearchResultGroup,
  SignalAction,
  WorkspaceValidationReport,
} from "../../../model/index.ts";
import type { Entry } from "../../agents/model.ts";
import { getShownInitiative, setShownInitiative } from "./shown-initiative.ts";

export interface ClientSnapshot extends WorkspaceSnapshot {
  readonly selfDev: boolean;
  /** The folder of the workspace on this machine. */
  readonly workspaceDir?: string;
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

function versionsDifferIn(detail: string): VersionsDiffer | null {
  try {
    const body = JSON.parse(detail) as {
      readonly error?: string;
      readonly versionsDiffer?: boolean;
      readonly prompt?: string;
    };
    return body.versionsDiffer
      ? new VersionsDiffer(body.error ?? "", body.prompt)
      : null;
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
    const differ = versionsDifferIn(detail);
    if (differ) throw differ;
    throw new Error(
      `Request failed (${res.status}): ${detail || res.statusText}`,
    );
  }
  return res;
}

export async function fetchSnapshot(): Promise<ClientSnapshot> {
  const staticPayload = getStaticPayload();
  if (staticPayload?.snapshot) {
    return staticPayload.snapshot;
  }
  const requested = getShownInitiative();
  const res = await requestJson("/api/snapshot", { cache: "no-store" }).catch(
    (err: unknown) => {
      // Someone deleted the initiative this tab shows, so show the open one.
      if (!requested || !/Initiative .* not found/.test(String(err))) throw err;
      if (getShownInitiative() === requested) setShownInitiative(null);
      return requestJson("/api/snapshot", { cache: "no-store" });
    },
  );
  const snapshot = (await res.json()) as ClientSnapshot;
  if (!getShownInitiative()) setShownInitiative(snapshot.activeInitiativeId);
  return snapshot;
}

export async function fetchValidation(): Promise<WorkspaceValidationReport> {
  if (isStaticReadOnlyMode()) {
    const snap = await fetchSnapshot();
    return snap.validation;
  }
  const res = await requestJson("/api/validation", { cache: "no-store" });
  return (await res.json()) as WorkspaceValidationReport;
}

export async function fetchDocsExplorer(): Promise<DocsExplorerReport> {
  const staticPayload = getStaticPayload();
  if (staticPayload?.docs) return staticPayload.docs;
  const res = await requestJson("/api/docs", { cache: "no-store" });
  return (await res.json()) as DocsExplorerReport;
}

export async function searchWorkspace(input: {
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
  const res = await requestJson(`/api/search?${params.toString()}`, {
    cache: "no-store",
  });
  return (await res.json()) as {
    readonly query: string;
    readonly hits: readonly SearchHit[];
    readonly groups: readonly SearchResultGroup[];
  };
}

export async function patchConfig(patch: {
  readonly title?: string;
  readonly goal?: string;
  readonly enabledPhases?: readonly PhaseId[];
  readonly agentLimitPerDay?: number | null;
}): Promise<void> {
  await requestJson("/api/config", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function saveRoleSettings(
  roleId: string,
  settings: {
    readonly shared: RoleSettings;
    readonly personal: PersonalSettings;
  },
): Promise<void> {
  await requestJson(`/api/role-settings/${encodeURIComponent(roleId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

/** What an agent did for a group of tasks. Null if there is no record of it. */
export async function readAgentRecord(
  groupId: string,
): Promise<readonly Entry[] | null> {
  const initiative = encodeURIComponent(getShownInitiative() ?? "");
  const response = await requestJson(
    `/api/agents/record/${encodeURIComponent(groupId)}?initiative=${initiative}`,
  );
  const { entries } = (await response.json()) as {
    readonly entries: readonly Entry[] | null;
  };
  return entries;
}

export async function createInitiative(input: {
  readonly title: string;
  readonly goal?: string;
  readonly playbookId?: string;
}): Promise<void> {
  const res = await requestJson("/api/initiatives", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  setShownInitiative(((await res.json()) as { readonly id: string }).id);
}

export async function activateInitiative(id: string): Promise<void> {
  await requestJson(`/api/initiatives/${encodeURIComponent(id)}/activate`, {
    method: "POST",
  });
  setShownInitiative(id);
}

export async function deleteInitiative(id: string): Promise<void> {
  await requestJson(`/api/initiatives/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function savePage(input: {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly docType?: DocumentType;
  readonly order?: number;
  readonly parentSlug?: string | null;
  readonly dependsOn?: readonly string[];
  readonly title: string;
  readonly summary: string;
  readonly guidance?: string;
  readonly body: string;
  /** Reject the save with `RevisionConflict` unless this is still the stored revision. */
  readonly ifRevision?: string;
}): Promise<PageDocument> {
  const { ifRevision, ...page } = input;
  const res = await requestJson("/api/pages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(ifRevision ? { "If-Match": ifRevision } : {}),
    },
    body: JSON.stringify(page),
  });
  return (await res.json()) as PageDocument;
}

export async function movePage(input: {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly parentSlug?: string | null;
  readonly order?: number;
}): Promise<PageDocument> {
  const res = await requestJson(
    `/api/pages/${encodeURIComponent(input.slug)}/move`,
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
  return (await res.json()) as PageDocument;
}

export async function deletePage(slug: string): Promise<void> {
  await requestJson(`/api/pages/${encodeURIComponent(slug)}`, {
    method: "DELETE",
  });
}

// --- Uniform Core Record Collections API ---

export async function listRecords(
  collection: string,
  phase?: PhaseId,
): Promise<readonly CollectionRecord[]> {
  const q = phase ? `?phase=${encodeURIComponent(phase)}` : "";
  const res = await requestJson(
    `/api/records/${encodeURIComponent(collection)}${q}`,
    { cache: "no-store" },
  );
  const body = (await res.json()) as {
    readonly records: readonly CollectionRecord[];
  };
  return body.records;
}

export async function upsertRecord(
  collection: string,
  data: Readonly<Record<string, unknown>>,
  id?: string,
): Promise<CollectionRecord> {
  const url = id
    ? `/api/records/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`
    : `/api/records/${encodeURIComponent(collection)}`;
  const res = await requestJson(url, {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(id ? { id } : {}), data }),
  });
  return (await res.json()) as CollectionRecord;
}

export async function deleteRecord(
  collection: string,
  id: string,
): Promise<void> {
  await requestJson(
    `/api/records/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
}

// --- Core Comments, Signals, Inbox, Drift, Archive, Impact ---

export async function addComment(input: {
  readonly phase: PhaseId;
  readonly target: CommentTarget;
  readonly body: string;
  readonly status?: Comment["status"];
  readonly context?: CommentContext;
  readonly agent?: string;
}): Promise<Comment> {
  const res = await requestJson("/api/comments", {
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
    await flushComments(
      input.signalTarget ?? (input.context?.selfDev ? "self-dev" : "workspace"),
    );
  }
  return saved;
}

/** Sends a comment to the thread of another one. An empty `agent` means Auto. */
export async function replyToComment(
  id: string,
  body: string,
  agent: string,
): Promise<void> {
  const response = await requestJson(
    `/api/comments/${encodeURIComponent(id)}/reply`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, ...(agent ? { agent } : {}) }),
    },
  );
  const reply = (await response.json()) as Comment;
  await flushComments(reply.context?.selfDev ? "self-dev" : "workspace");
}

/** Withdraws work that no agent has started. */
export async function cancelSignal(id: string, taskId?: string): Promise<void> {
  await requestJson(`/api/signals/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(taskId ? { taskId } : {}),
  });
}

/** Returns a claimed signal to the queue and invalidates the current agent's claim. */
export async function releaseSignal(id: string): Promise<void> {
  await requestJson(`/api/signals/${encodeURIComponent(id)}/release`, {
    method: "POST",
  });
}

/** Offers failed or skipped work to an agent again. */
export async function sendTasksAgain(
  signalId: string,
  taskIds: readonly string[],
  agent?: string,
): Promise<void> {
  await requestJson(`/api/signals/${encodeURIComponent(signalId)}/send-again`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ taskIds, agent }),
  });
}

/** Gives a task that nobody started yet to another agent. An empty `agent` means Auto. */
export async function chooseTaskAgent(
  signalId: string,
  taskId: string,
  agent: string,
): Promise<void> {
  await requestJson(`/api/signals/${encodeURIComponent(signalId)}/agent`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ taskId, agent }),
  });
}

/** An empty list of roles means all of them. */
export async function changeExternalAgent(
  id: string,
  profile: { readonly name: string; readonly roles: readonly string[] },
): Promise<void> {
  await requestJson(`/api/external-agents/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
}

export async function forgetExternalAgent(id: string): Promise<void> {
  await requestJson(`/api/external-agents/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function sendCommentAgain(
  id: string,
  agent?: string,
): Promise<void> {
  await requestJson(`/api/comments/${encodeURIComponent(id)}/send-again`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent }),
  });
}

export async function updateComment(
  id: string,
  patch: {
    readonly body?: string;
    readonly status?: Comment["status"];
    readonly resolutionNote?: string;
  },
): Promise<Comment> {
  const res = await requestJson(`/api/comments/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return (await res.json()) as Comment;
}

export async function deleteComment(id: string): Promise<void> {
  await requestJson(`/api/comments/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function flushComments(
  signalTarget: "workspace" | "self-dev" = "workspace",
): Promise<void> {
  await requestJson("/api/comments/flush", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ signalTarget }),
  });
}

export async function emitSignal(input: {
  readonly mode: "single" | "batch";
  readonly signalTarget?: "workspace" | "self-dev";
  readonly items: readonly {
    readonly action: SignalAction;
    readonly phase?: PhaseId;
    readonly target?: CommentTarget;
    readonly message: string;
    /** The agent that the user chose. Leave it out for Auto. */
    readonly agent?: string;
    readonly metadata?: Readonly<Record<string, unknown>>;
  }[];
}): Promise<void> {
  await requestJson("/api/signals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function markInboxRead(id?: string): Promise<void> {
  await requestJson("/api/inbox/read", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(id ? { id } : {}) }),
  });
}

export async function deleteInboxItem(id: string): Promise<void> {
  await requestJson(`/api/inbox/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function clearInbox(): Promise<void> {
  await requestJson("/api/inbox", {
    method: "DELETE",
  });
}

export async function reconcileArtifacts(
  ids?: readonly string[],
): Promise<void> {
  await requestJson("/api/reconcile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(ids ? { ids } : {}) }),
  });
}

export async function closeIteration(
  summary?: string,
): Promise<ArchivedIteration> {
  const res = await requestJson("/api/iterations/close", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...(summary ? { summary } : {}) }),
  });
  return (await res.json()) as ArchivedIteration;
}

export async function saveImpactReport(input: {
  readonly summary: string;
  readonly overallVerdict?: ImpactVerdict | null;
  readonly recordedMeasures: readonly RecordedImpactMeasure[];
}): Promise<EvaluatedImpactReport> {
  const res = await requestJson("/api/impact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await res.json()) as EvaluatedImpactReport;
}

import {
  FileText,
  Link2,
  Paperclip,
  Pencil,
  Save,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { type ChangeEvent, type DragEvent, useRef, useState } from "react";
import {
  AgentChoice,
  type BlockRenderProps,
  deleteRecord,
  emitSignal,
  MarkdownViewer,
  mayDo,
  type SidebarViewRenderProps,
  type SidebarViewSpec,
  shortcut,
  upsertRecord,
  useDraft,
  useWarnBeforeLeaving,
} from "../../../../../client.ts";
import { recordAnchor, recordArtifactId } from "../../../../../model/index.ts";
import type { Source, SourceAttachment } from "../../../model/chains/index.ts";
import { CollectionLinkStrip } from "../shared/collection-link-strip.tsx";
import { PLAYBOOK } from "../shared/contributor.ts";

function SourcesView({
  records,
  snapshot,
  onNavigatePage,
  onReload,
}: SidebarViewRenderProps) {
  const list = records.map((r) => r.data as unknown as Source);
  const [content, setContent] = useDraft("source", "");
  const [attachments, setAttachments] = useState<SourceAttachment[]>([]);
  useWarnBeforeLeaving(attachments.length > 0);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [agent, setAgent] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [editingId, setEditingId] = useDraft<string | null>(
    "edit-source",
    null,
  );
  const [editTitle, setEditTitle] = useDraft("edit-source-title", "");
  const [editUrl, setEditUrl] = useDraft("edit-source-url", "");
  const [editContent, setEditContent] = useDraft("edit-source-content", "");
  const [savingEdit, setSavingEdit] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readOnly = !mayDo("write");

  const readFiles = async (files: FileList | File[]) => {
    const loaded = await Promise.all(
      Array.from(files).map(
        (file) =>
          new Promise<SourceAttachment>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                id: `att-${crypto.randomUUID().slice(0, 8)}`,
                name: file.name,
                mimeType: file.type || "application/octet-stream",
                size: file.size,
                dataUrl: String(reader.result ?? ""),
              });
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          }),
      ),
    );
    setAttachments((prev) => [...prev, ...loaded]);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void readFiles(e.target.files);
      e.target.value = "";
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void readFiles(e.dataTransfer.files);
    }
  };

  const handleSend = async () => {
    const raw = content.trim();
    if (!raw && attachments.length === 0) return;

    const urlMatch = raw.match(/^https?:\/\/\S+$/i);
    const detectedUrl = urlMatch ? urlMatch[0] : undefined;
    const derivedTitle =
      raw
        .split("\n")
        .map((l) => l.replace(/^#+\s*/, "").trim())
        .find((l) => l.length > 0)
        ?.slice(0, 72) ||
      attachments[0]?.name ||
      "Note";
    const derivedKind: Source["kind"] =
      attachments.length > 0 ? "upload" : detectedUrl ? "link" : "note";

    setBusy(true);
    try {
      const id = `src-${crypto.randomUUID().slice(0, 8)}`;
      await upsertRecord(
        PLAYBOOK,
        "sources",
        {
          id,
          title: derivedTitle,
          kind: derivedKind,
          content: raw,
          ...(detectedUrl ? { url: detectedUrl } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          addedAt: new Date().toISOString(),
        },
        id,
      );

      await emitSignal({
        signalTarget: "workspace",
        tasks: [
          {
            action: "fetch-source",
            phase: "discover",
            target: { kind: "source", id, label: derivedTitle },
            ...(agent ? { chosenAgent: agent } : {}),
            message:
              raw ||
              `Read the source "${derivedTitle}" with its ${attachments.length} files, and use it for the pages.`,
            metadata: {
              sourceId: id,
              ...(detectedUrl ? { url: detectedUrl } : {}),
              ...(attachments.length > 0
                ? { attachmentNames: attachments.map((a) => a.name) }
                : {}),
            },
          },
        ],
      });

      setContent("");
      setAttachments([]);
      onReload();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (src: Source) => {
    setEditingId(src.id);
    setEditTitle(src.title);
    setEditUrl(src.url ?? "");
    setEditContent(src.content ?? "");
  };

  const saveEdit = async (src: Source) => {
    setSavingEdit(true);
    try {
      const nextTitle = editTitle.trim() || src.title;
      const nextUrl = editUrl.trim();
      await upsertRecord(
        PLAYBOOK,
        "sources",
        {
          ...src,
          title: nextTitle,
          content: editContent,
          ...(nextUrl ? { url: nextUrl } : { url: undefined }),
        },
        src.id,
      );
      setEditingId(null);
      onReload();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemove = async (id: string) => {
    setRemovingId(id);
    try {
      await deleteRecord(PLAYBOOK, "sources", id);
      if (editingId === id) setEditingId(null);
      onReload();
    } finally {
      setRemovingId(null);
    }
  };

  const kinds = Array.from(new Set(list.map((s) => s.kind)));
  const q = search.trim().toLowerCase();
  const filtered = list.filter((src) => {
    if (kindFilter !== "all" && src.kind !== kindFilter) return false;
    if (q) {
      const hay =
        `${src.title} ${src.content} ${src.url ?? ""} ${src.kind}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div
      className="at-surface mx-auto max-w-4xl space-y-5 border p-5"
      data-atelier-component="sources-view"
    >
      <div>
        <h2 className="text-sm font-semibold">Sources ({list.length})</h2>
        <p className="at-text-muted mt-0.5 text-xs">
          Add a note, a link, or a file as evidence. An agent reads it and uses
          it for the pages in Discover.
        </p>
      </div>

      {!readOnly && (
        <section
          aria-label="Add a source"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className="at-subtle border p-3 transition"
          style={
            isDragging
              ? {
                  borderColor: "var(--accent-bg)",
                  backgroundColor: "var(--accent-subtle)",
                }
              : undefined
          }
        >
          <textarea
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onPaste={(e) => {
              if (e.clipboardData.files.length > 0) {
                void readFiles(e.clipboardData.files);
              }
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Write a note, or paste a link, an image, or a file"
            className="w-full resize-y bg-transparent text-sm focus:outline-none"
          />

          {attachments.length > 0 && (
            <div className="at-border-subtle mt-2 flex flex-wrap gap-2 border-t pt-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="at-surface relative flex items-center gap-2 border p-1.5 pr-7 text-xs"
                >
                  {att.mimeType.startsWith("image/") ? (
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="h-10 w-10 object-cover"
                    />
                  ) : (
                    <FileText className="at-text-muted h-5 w-5" />
                  )}
                  <div className="max-w-36 truncate">
                    <div className="truncate font-medium">{att.name}</div>
                    <div className="at-text-muted text-[10px]">
                      {Math.max(1, Math.round(att.size / 1024))} KB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((a) => a.id !== att.id),
                      )
                    }
                    aria-label={`Remove ${att.name}`}
                    className="at-text-muted absolute top-1 right-1 p-0.5 hover:opacity-75"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="at-border-subtle mt-2 flex items-center justify-between border-t pt-2">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.md,.txt,.json,.yaml,.yml,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
              >
                <Paperclip className="h-3.5 w-3.5" />
                Attach files or images
              </button>
              <span className="at-text-muted hidden text-[11px] sm:inline">
                or drop or paste them here. {shortcut("Enter")} sends.
              </span>
            </div>

            <div className="flex items-center gap-2">
              <AgentChoice
                compact
                snapshot={snapshot}
                value={agent}
                onChange={setAgent}
                auto={{ action: "fetch-source" }}
              />
              <button
                type="button"
                disabled={busy || (!content.trim() && attachments.length === 0)}
                onClick={() => void handleSend()}
                className="at-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send to an agent
              </button>
            </div>
          </div>
        </section>
      )}

      {list.length > 0 && (
        <div className="at-border-subtle space-y-3 border-t pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${list.length} sources…`}
              className="at-input min-w-44 flex-1 px-2.5 py-1.5 text-xs"
            />
            {kinds.length > 1 && (
              <select
                aria-label="Filter sources by kind"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
                className="at-input px-2 py-1.5 font-mono text-xs uppercase"
              >
                <option value="all">All kinds ({list.length})</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            )}
          </div>

          {filtered.length === 0 ? (
            <p className="at-text-muted text-xs">No matching sources.</p>
          ) : (
            <ul className="space-y-3">
              {filtered.map((src) => {
                const isEditing = editingId === src.id;
                return (
                  <li
                    key={src.id}
                    id={recordAnchor(src.id)}
                    data-atelier-artifact={recordArtifactId("sources", src.id)}
                    className="at-subtle border p-3.5 text-xs"
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder="Source title"
                          className="at-input w-full px-2.5 py-1.5 text-xs font-semibold"
                        />
                        <input
                          type="url"
                          value={editUrl}
                          onChange={(e) => setEditUrl(e.target.value)}
                          placeholder="URL (optional)"
                          className="at-input w-full px-2.5 py-1.5 text-xs"
                        />
                        <textarea
                          rows={6}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          placeholder="Text in Markdown"
                          className="at-input w-full p-2.5 font-mono text-xs leading-relaxed"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="at-btn-secondary px-2.5 py-1 text-xs"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => void saveEdit(src)}
                            className="at-btn-primary inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold disabled:opacity-40"
                          >
                            <Save className="h-3 w-3" />
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[13px] font-semibold">
                            {src.title}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="at-surface at-text-support border px-2 py-0.5 font-mono text-[10px] font-medium uppercase">
                              {src.kind}
                            </span>
                            {!readOnly && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEdit(src)}
                                  title={`Edit "${src.title}"`}
                                  aria-label={`Edit source ${src.title}`}
                                  className="at-btn-secondary inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={removingId === src.id}
                                  onClick={() => void handleRemove(src.id)}
                                  title={`Remove "${src.title}"`}
                                  aria-label={`Remove source ${src.title}`}
                                  className="at-btn-secondary inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium disabled:opacity-40"
                                  style={{ color: "var(--danger-text)" }}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        {src.url && (
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 hover:underline"
                            style={{ color: "var(--accent-text)" }}
                          >
                            <Link2 className="h-3 w-3" />
                            {src.url}
                          </a>
                        )}
                        {src.content && (
                          <div
                            data-atelier-component="source-content"
                            className="at-text-support mt-2 text-xs leading-relaxed"
                          >
                            <MarkdownViewer
                              content={src.content}
                              onNavigatePage={onNavigatePage}
                            />
                          </div>
                        )}
                        {src.attachments && src.attachments.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {src.attachments.map((att) =>
                              att.mimeType.startsWith("image/") ? (
                                <a
                                  key={att.id}
                                  href={att.dataUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="at-surface overflow-hidden border"
                                >
                                  <img
                                    src={att.dataUrl}
                                    alt={att.name}
                                    className="h-24 w-32 object-cover"
                                  />
                                </a>
                              ) : (
                                <a
                                  key={att.id}
                                  href={att.dataUrl}
                                  download={att.name}
                                  className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1"
                                >
                                  <FileText className="at-text-muted h-3.5 w-3.5" />
                                  {att.name}
                                </a>
                              ),
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export const sourcesView: SidebarViewSpec = {
  id: "sources",
  label: "Sources",
  phase: "discover",
  collection: "sources",
  order: 50,
  render: SourcesView,
};

export const SourcesBlock = (props: BlockRenderProps) => (
  <CollectionLinkStrip
    label="Sources"
    collection="sources"
    viewId="sources"
    snapshot={props.snapshot}
    onNavigateView={props.onNavigateView}
  />
);

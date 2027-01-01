import { ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { NewPermissions } from "../../../application/access/index.ts";
import type {
  ExtensionsAnswer,
  WaitingExtension,
} from "../../protocol/extensions.ts";
import { useIsAdmin } from "../access/session.ts";
import { allowExtension, fetchExtensions } from "../api.ts";
import { Dialog } from "../components/Dialog.tsx";
import { openSocket } from "../socket.ts";
import {
  fetchNewPermissions,
  NewPermissionsDialog,
} from "./NewPermissions.tsx";

interface LiveMessage {
  readonly type: string;
  readonly reason?: string;
}
const ABOUT_THIS = new Set(["connected", "access-changed", "client-changed"]);

/**
 * Asks about extensions that may not run yet. It is beside the rest of the app and not inside,
 * because an initiative can need the Playbook of such an extension before it shows anything.
 */
export function ExtensionApproval() {
  const [answer, setAnswer] = useState<ExtensionsAnswer>({ waiting: [] });
  const [added, setAdded] = useState<NewPermissions | null>(null);
  const [open, setOpen] = useState(false);
  const isAdmin = useIsAdmin();

  const load = useCallback(async () => {
    try {
      setAnswer(await fetchExtensions());
      setAdded(isAdmin ? await fetchNewPermissions() : null);
    } catch {
      // The server is away. The next event asks again.
    }
  }, [isAdmin]);
  useEffect(() => {
    void load();
    return openSocket("/api/events", (data) => {
      const { type, reason } = JSON.parse(data) as LiveMessage;
      if (ABOUT_THIS.has(type) || reason === "extensions") void load();
    }).close;
  }, [load]);

  const { waiting, restart } = answer;
  // First which code runs, and then who gets what it adds.
  const newPermissions = waiting.length === 0 ? added : null;
  if (!isAdmin || (waiting.length === 0 && !restart && !newPermissions)) {
    return null;
  }
  const text = newPermissions
    ? "Extensions add permissions that nobody has yet"
    : waiting.length === 0
      ? "Restart Atelier to use the new code of an extension"
      : waiting.length === 1
        ? `The extension "${waiting[0]?.name}" waits for you`
        : `${waiting.length} extensions wait for you`;
  return (
    <>
      <div
        role="status"
        className="at-surface fixed bottom-4 left-1/2 z-[70] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 border px-3 py-2 text-xs shadow-xl"
        data-atelier-component="extensions-wait"
      >
        <ShieldAlert
          className="h-4 w-4 shrink-0"
          style={{ color: "var(--warn-text)" }}
        />
        <span className="font-semibold">{text}</span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="at-btn-primary shrink-0 px-2.5 py-1 font-semibold"
        >
          {waiting.length === 0 && !newPermissions ? "Show how" : "Show"}
        </button>
      </div>
      {open && newPermissions && (
        <NewPermissionsDialog
          // Choices are about what was shown.
          key={newPermissions.version}
          waiting={newPermissions}
          onChanged={load}
          onClose={() => setOpen(false)}
        />
      )}
      {open && !newPermissions && (
        <ApprovalDialog
          {...answer}
          onAllowed={load}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ApprovalDialog({
  waiting,
  restart,
  onAllowed,
  onClose,
}: ExtensionsAnswer & {
  readonly onAllowed: () => Promise<void>;
  readonly onClose: () => void;
}) {
  return (
    <Dialog
      title={
        waiting.length > 0 ? "Allow extensions to run?" : "Restart Atelier"
      }
      onClose={onClose}
      component="extension-approval"
    >
      {waiting.length > 0 && (
        <p className="at-text-support leading-relaxed">
          An extension can do everything that you can do on this machine, such
          as reading and changing your files. Only allow code that you know.
          Until then it does not run, and what it brings is missing. Atelier
          asks again when the code changes.
        </p>
      )}
      {restart && (
        <p className="leading-relaxed">
          Atelier still runs the code from before. Stop it in its terminal and
          start it again with <code className="break-all">{restart}</code>
        </p>
      )}
      <ul className="space-y-3">
        {waiting.map((extension) => (
          <WaitingItem
            key={`${extension.name} ${extension.digest}`}
            extension={extension}
            onAllowed={onAllowed}
          />
        ))}
      </ul>
    </Dialog>
  );
}

function WaitingItem({
  extension,
  onAllowed,
}: {
  readonly extension: WaitingExtension;
  readonly onAllowed: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { name, approval, path, onServer, inBrowser, outside } = extension;
  const allow = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await allowExtension(extension);
      await onAllowed();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="at-border space-y-2 border p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="font-semibold">
            {name}{" "}
            <span className="at-text-support font-normal">
              {approval === "new" ? "is new" : "changed since it was allowed"}
            </span>
          </p>
          <p className="at-text-support">
            Runs{" "}
            {[
              ...(onServer ? ["on your machine"] : []),
              ...(inBrowser ? ["in this browser"] : []),
            ].join(" and ")}
          </p>
          <p className="at-text-muted font-mono break-all">{path}</p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void allow()}
          aria-label={`Allow ${name}`}
          className="at-btn-primary shrink-0 px-3 py-1.5 font-semibold disabled:opacity-60"
        >
          {busy ? "Loading…" : "Allow"}
        </button>
      </div>
      {outside.length > 0 && (
        <details>
          <summary className="at-text-support cursor-pointer">
            Also uses {outside.length}{" "}
            {outside.length === 1 ? "package or file" : "packages and files"}{" "}
            from elsewhere
          </summary>
          <p className="at-text-muted mt-1 font-mono break-all">
            {outside.join(", ")}
          </p>
        </details>
      )}
      {problem && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          {problem}
        </p>
      )}
    </li>
  );
}

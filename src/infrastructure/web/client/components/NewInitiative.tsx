import { X } from "lucide-react";
import { useState } from "react";
import type { RefusedInitiative } from "../../../../application/ports/repository.ts";
import { initiativeIdFrom, type Playbook } from "../../../../model/index.ts";
import { createInitiative } from "../api.ts";
import { useWarnBeforeLeaving } from "../drafts.ts";

function NewInitiativeForm({
  playbooks,
  playbookId: firstPlaybookId,
  onCreated,
  onClose,
}: {
  readonly playbooks: readonly Playbook[];
  readonly playbookId?: string | undefined;
  readonly onCreated: () => void | Promise<void>;
  /** Missing if there is nothing else to show. */
  readonly onClose?: () => void;
}) {
  const [title, setTitle] = useState("");
  /** Null until the user types one, so that it follows the title. */
  const [ownId, setOwnId] = useState<string | null>(null);
  const [goal, setGoal] = useState("");
  const [playbookId, setPlaybookId] = useState(
    firstPlaybookId ?? playbooks[0]?.id ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useWarnBeforeLeaving(Boolean(title || goal || ownId));
  const id = ownId ?? (title.trim() ? initiativeIdFrom(title) : "");

  const create = async () => {
    setSaving(true);
    setProblem(null);
    try {
      await createInitiative({
        title: title.trim(),
        id: id.trim(),
        ...(goal.trim() ? { goal: goal.trim() } : {}),
        ...(playbookId ? { playbookId } : {}),
      });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setSaving(false);
      return;
    }
    await onCreated();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
      className="at-surface at-border w-full max-w-md space-y-3 border p-5 shadow-xl"
      data-atelier-component="initiative-form"
    >
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold">New initiative</h3>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="at-text-muted p-1 hover:opacity-80"
            aria-label="Close new initiative dialog"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <div className="space-y-2.5">
        <label className="block text-xs font-semibold">
          Title
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Payment Retry Redesign"
            className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
          />
        </label>
        <label className="block text-xs font-semibold">
          Id
          <input
            type="text"
            required
            value={id}
            onChange={(e) => setOwnId(e.target.value || null)}
            aria-describedby="initiative-id"
            aria-invalid={problem !== null}
            placeholder="payment-retry-redesign"
            className="at-input mt-1 w-full px-2.5 py-1.5 font-mono text-xs"
          />
        </label>
        <p id="initiative-id" className="at-text-support text-xs">
          The name of its folder. Commands and addresses use it, and a new title
          does not change it.
        </p>
        <label className="block text-xs font-semibold">
          Goal (optional)
          <textarea
            rows={2}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="One-sentence outcome for this initiative"
            className="at-input mt-1 w-full p-2 text-xs"
          />
        </label>
        <label className="block text-xs font-semibold">
          Playbook
          <select
            value={playbookId}
            onChange={(e) => setPlaybookId(e.target.value)}
            aria-describedby="initiative-playbook"
            className="at-input mt-1 w-full px-2.5 py-1.5 text-xs"
          >
            {playbooks.map((pb) => (
              <option key={pb.id} value={pb.id}>
                {pb.name} (v{pb.version})
              </option>
            ))}
          </select>
        </label>
        <p id="initiative-playbook" className="at-text-support text-xs">
          {playbooks.find((pb) => pb.id === playbookId)?.description}
        </p>
      </div>
      {problem && (
        <p role="alert" className="text-xs font-semibold">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={!title.trim() || saving}
          className="at-btn-primary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
        >
          Create initiative
        </button>
      </div>
    </form>
  );
}

export function NewInitiativeDialog(
  props: Parameters<typeof NewInitiativeForm>[0] & {
    readonly onClose: () => void;
  },
) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop dismiss click
    // biome-ignore lint/a11y/useKeyWithClickEvents: the form handles the keyboard
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.55)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <NewInitiativeForm {...props} />
    </div>
  );
}

/** What a workspace without any initiative shows. */
export function FirstInitiative({
  playbooks,
  refused,
  onCreated,
}: {
  readonly playbooks: readonly Playbook[];
  readonly refused: readonly RefusedInitiative[];
  readonly onCreated: () => void | Promise<void>;
}) {
  return (
    <main className="at-page flex min-h-screen flex-col items-center justify-center gap-4 p-4">
      <p className="at-text-support max-w-md text-center text-sm">
        This workspace has no initiative on this branch yet. Create one to
        start.
      </p>
      {refused.map((r) => (
        <p key={r.id} role="alert" className="max-w-md text-xs">
          {r.reason}
        </p>
      ))}
      <NewInitiativeForm playbooks={playbooks} onCreated={onCreated} />
    </main>
  );
}

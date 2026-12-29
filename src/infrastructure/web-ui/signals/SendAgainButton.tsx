import { type ReactNode, useState } from "react";

/** Sends work to an agent once more, and says why if that is not possible. */
export function SendAgainButton({
  onSend,
  children,
}: {
  readonly onSend: () => Promise<void>;
  /** Shown next to the button, such as a choice of the agent. */
  readonly children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSend();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void send()}
          data-atelier-component="send-again-btn"
          className="at-btn-secondary px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50"
        >
          Send again
        </button>
        {children}
      </div>
      {error && (
        <p className="mt-1" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

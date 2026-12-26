import { useState } from "react";

/** Sends work to an agent once more, and says why if that is not possible. */
export function SendAgainButton({
  onSend,
}: {
  readonly onSend: () => Promise<void>;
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
      <button
        type="button"
        disabled={busy}
        onClick={() => void send()}
        data-atelier-component="send-again-btn"
        className="at-btn-secondary px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50"
      >
        Send again
      </button>
      {error && (
        <p className="mt-1" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

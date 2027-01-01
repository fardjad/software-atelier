import { useState } from "react";

/** Runs one change at a time, and keeps why the last one failed. */
export function useAction(onDone: () => void): {
  readonly busy: boolean;
  readonly error: string | null;
  /** True if it worked. */
  readonly run: (change: () => Promise<unknown>) => Promise<boolean>;
} {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      onDone();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function ActionError({ error }: { readonly error: string | null }) {
  return (
    error && (
      <p
        role="alert"
        className="text-xs"
        style={{ color: "var(--danger-text)" }}
      >
        {error}
      </p>
    )
  );
}

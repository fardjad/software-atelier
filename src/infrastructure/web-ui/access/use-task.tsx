import { type ReactNode, useState } from "react";

/** Runs one thing at a time, and shows what went wrong. */
export function useTask(): {
  readonly busy: boolean;
  readonly problem: ReactNode;
  readonly run: (task: () => Promise<unknown>) => void;
} {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  return {
    busy,
    problem: text && (
      <p role="alert" style={{ color: "var(--danger-text)" }}>
        {text}
      </p>
    ),
    run: (task) => {
      setBusy(true);
      setText("");
      task()
        .catch((err) => setText(err instanceof Error ? err.message : `${err}`))
        .finally(() => setBusy(false));
    },
  };
}

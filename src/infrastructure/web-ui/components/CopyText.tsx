import { Copy } from "lucide-react";
import { useState } from "react";

/** A text to use somewhere else, such as a command, with a button that copies it. */
export function CopyText({
  label,
  text,
}: {
  readonly label: string;
  readonly text: string;
}) {
  const [note, setNote] = useState("Copy");
  return (
    <div className="space-y-1">
      <p className="font-semibold">{label}</p>
      <div className="flex items-start gap-2">
        <code className="at-subtle min-w-0 flex-1 border p-2 text-xs break-all">
          {text}
        </code>
        <button
          type="button"
          aria-label={`Copy: ${label}`}
          className="at-btn-secondary inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-xs"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => setNote("Copied"),
              () => setNote("Copy it yourself"),
            )
          }
        >
          <Copy className="h-3 w-3" />
          {note}
        </button>
      </div>
    </div>
  );
}

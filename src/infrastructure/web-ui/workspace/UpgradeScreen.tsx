import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { VersionsDiffer } from "../api.ts";

/** Covers everything, also open dialogs, because nothing can be read or saved until the versions match again. */
export function UpgradeScreen({
  problem: { message, prompt },
}: {
  readonly problem: VersionsDiffer;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="upgrade-title"
      className="at-page fixed inset-0 z-[60] overflow-auto p-6"
      data-atelier-component="upgrade-screen"
    >
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 id="upgrade-title" className="text-lg font-semibold">
          {prompt
            ? "This workspace needs an upgrade"
            : "Atelier is older than this workspace"}
        </h1>
        <p className="text-sm">{message}</p>
        {prompt && (
          <>
            <button
              type="button"
              className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
              onClick={() =>
                void navigator.clipboard
                  .writeText(prompt)
                  .then(() => setCopied(true))
              }
            >
              {copied ? (
                <Check className="h-3 w-3" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              {copied ? "Copied" : "Copy the prompt"}
            </button>
            <pre className="at-surface border p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap">
              {prompt}
            </pre>
          </>
        )}
        <p className="at-text-muted text-xs">
          This goes away by itself when the workspace fits again. Text that you
          did not send yet is still there afterwards.
        </p>
      </div>
    </div>
  );
}

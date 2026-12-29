import { AlertTriangle } from "lucide-react";
import { type ReactNode, useEffect } from "react";

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  /** Shown as the default choice, such as "Merge 3 pages". */
  readonly primaryLabel?: string;
  readonly onPrimary?: () => void;
  readonly confirmLabel?: string;
  /** Without it, the only choice is the primary one. */
  readonly onConfirm?: (() => void) | undefined;
  readonly onCancel: () => void;
  /** Something to choose before the primary action. */
  readonly children?: ReactNode;
}

export function ConfirmDialog({
  open,
  title,
  description,
  primaryLabel,
  onPrimary,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener closes dialog
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-atelier-component="confirm-dialog"
      onClick={onCancel}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: stops backdrop dismiss click */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: dialog buttons handle keyboard */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="at-surface w-full max-w-md border p-5"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0"
            style={{ color: "var(--danger-text)" }}
          />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-bold">{title}</h3>
            <p className="at-text-support mt-1.5 text-xs leading-relaxed">
              {description}
            </p>
          </div>
        </div>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            Cancel
          </button>
          {onConfirm && (
            <button
              type="button"
              onClick={onConfirm}
              data-atelier-component="confirm-discard-btn"
              className="border px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
              style={{
                backgroundColor: "var(--danger-subtle)",
                borderColor: "var(--danger-text)",
                color: "var(--danger-text)",
              }}
            >
              {confirmLabel}
            </button>
          )}
          {primaryLabel && onPrimary && (
            <button
              type="button"
              onClick={onPrimary}
              data-atelier-component="confirm-primary-btn"
              className="at-btn-primary px-3 py-1.5 text-xs font-semibold transition hover:opacity-90"
            >
              {primaryLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

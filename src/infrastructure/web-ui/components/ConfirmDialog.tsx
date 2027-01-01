import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { Dialog } from "./Dialog.tsx";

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
  if (!open) return null;
  return (
    <Dialog title={title} onClose={onCancel} component="confirm-dialog">
      <div className="flex items-start gap-3">
        <AlertTriangle
          className="mt-0.5 h-4 w-4 shrink-0"
          style={{ color: "var(--danger-text)" }}
        />
        <p className="at-text-support text-xs leading-relaxed">{description}</p>
      </div>
      {children}
      <div className="flex flex-wrap justify-end gap-2">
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
    </Dialog>
  );
}

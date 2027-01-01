import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";

/** A window over the page. The browser keeps the focus inside, and gives it back at the end. */
export function Dialog({
  title,
  onClose,
  busy = false,
  component,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  /** Nobody can close it while a change runs, because that would not stop the change. */
  readonly busy?: boolean;
  /** Its name for tests and for comments about Atelier. */
  readonly component: string;
  readonly children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const shown = dialog.current;
    shown?.showModal();
    // Not a button, so that a key pressed by accident does nothing.
    heading.current?.focus();
    return () => shown?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      data-atelier-component={component}
      className="at-surface m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl flex-col gap-4 overflow-auto overscroll-contain border p-5 text-sm backdrop:bg-black/60 open:flex"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClose={(e) => {
        // A browser closes it by itself if somebody presses Escape again and again.
        if (e.currentTarget.open) return;
        if (busy) e.currentTarget.showModal();
        else onClose();
      }}
      onKeyDown={(e) => {
        // What is below it listens to this key too.
        if (e.key === "Escape") e.stopPropagation();
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <h2
          ref={heading}
          id={titleId}
          tabIndex={-1}
          className="text-base font-bold outline-none"
        >
          {title}
        </h2>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          aria-label="Close"
          className="at-text-muted p-0.5 hover:opacity-75 disabled:opacity-40"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

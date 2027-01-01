import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef } from "react";

const CAN_FOCUS =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

/** Open dialogs, the newest last. Only that one listens to keys. */
const open: object[] = [];

/** A window over the page. It keeps the focus inside, and gives it back at the end. */
export function Dialog({
  title,
  onClose,
  component,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  /** Its name for tests and for comments about Atelier. */
  readonly component: string;
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    const self = {};
    open.push(self);
    // Not a button, so that a key pressed by accident does nothing.
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (open.at(-1) !== self) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      } else if (e.key === "Tab") keepInside(e, box.current);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      open.splice(open.indexOf(self), 1);
      (before as HTMLElement | null)?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-black/60 p-4">
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-atelier-component={component}
        className="at-surface flex max-h-full w-full max-w-xl flex-col gap-4 overflow-auto border p-5 text-sm outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-base font-bold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="at-text-muted p-0.5 hover:opacity-75"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function keepInside(e: KeyboardEvent, box: HTMLElement | null): void {
  const all = [...(box?.querySelectorAll<HTMLElement>(CAN_FOCUS) ?? [])];
  const [first] = all;
  const last = all.at(-1);
  if (!box || !first || !last) return;
  const at = document.activeElement;
  const isOutside = !box.contains(at);
  if (e.shiftKey && (at === first || at === box || isOutside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (at === last || isOutside)) {
    e.preventDefault();
    first.focus();
  }
}

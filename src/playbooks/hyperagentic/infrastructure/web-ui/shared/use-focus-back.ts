import { type RefObject, useEffect, useRef } from "react";

/** Gives the focus back to the button of a form that replaced it, once the form is closed. */
export function useFocusBack<T extends string>(
  open: T | null,
): (form: T) => RefObject<HTMLButtonElement | null> | undefined {
  const last = useRef<T | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) last.current = open;
    else if (last.current) {
      last.current = null;
      button.current?.focus();
    }
  }, [open]);
  return (form) => (last.current === form ? button : undefined);
}

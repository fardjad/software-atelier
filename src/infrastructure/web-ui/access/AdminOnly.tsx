import type { ReactNode } from "react";
import { useIsAdmin } from "./session.ts";

/** Fields and buttons that only work for an admin. Everybody else sees them, but cannot use them. */
export function AdminOnly({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const isAdmin = useIsAdmin();
  return (
    <fieldset
      disabled={!isAdmin}
      title={isAdmin ? undefined : "Only an admin can change this"}
      className={`min-w-0 ${className ?? ""} ${isAdmin ? "" : "opacity-60"}`}
    >
      {children}
    </fieldset>
  );
}

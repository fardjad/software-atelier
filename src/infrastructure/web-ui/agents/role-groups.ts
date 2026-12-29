import type { Role } from "../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";

export interface RoleGroup {
  /** The Playbook or extension that the roles come from, or Core. */
  readonly from: string;
  readonly roles: readonly Role[];
}

/** Groups roles by where they come from. Core is first, because of the assistant. */
export function groupRoles(
  roles: readonly Role[],
  { playbook, playbooks }: Pick<ClientSnapshot, "playbook" | "playbooks">,
): readonly RoleGroup[] {
  const ids = [...new Set(roles.map((r) => r.playbook))].sort((a, b) => {
    const rank = (id: string | undefined) =>
      id === undefined ? 0 : id === playbook.id ? 1 : 2;
    return rank(a) - rank(b);
  });
  return ids.map((id) => ({
    from:
      id === undefined
        ? "Core"
        : ([playbook, ...playbooks].find((p) => p.id === id)?.name ?? id),
    roles: roles.filter((r) => r.playbook === id),
  }));
}

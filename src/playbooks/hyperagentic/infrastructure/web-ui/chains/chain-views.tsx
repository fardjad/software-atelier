import type { SidebarViewSpec } from "../../../../../client.ts";
import { chainsOf } from "../../../model/chains/index.ts";
import { ChainList } from "./chain-list.tsx";

export const chainsView: SidebarViewSpec = {
  id: "chains",
  label: "Chains",
  phase: "discover",
  first: true,
  order: 0,
  badgeCount: (snap) => chainsOf(snap).filter((c) => c.gap).length,
  render: ChainList,
};

export const CodebaseExplorerBlock = () => (
  <div className="at-subtle border p-3 text-xs">
    This block has no content yet.
  </div>
);

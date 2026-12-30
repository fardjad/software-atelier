import type { SidebarViewSpec } from "../../../../../client.ts";
import { AtelierImpactView } from "./AtelierImpactView.tsx";

// Record search lands on the assessment and measures in Atelier Impact.
export const impactRecordViews = (["assessment", "measures"] as const).map(
  (collection): SidebarViewSpec => ({
    id: collection,
    label: "Atelier Impact",
    collection,
    phaseBadgeCount: () => null,
    render: ({ snapshot, onReload }) => (
      <AtelierImpactView
        report={snapshot.impact}
        snapshot={snapshot}
        onReload={onReload}
        initialTab="initiative"
      />
    ),
  }),
);

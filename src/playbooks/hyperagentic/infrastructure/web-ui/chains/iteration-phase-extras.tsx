import type { PlaybookViewsSpec } from "../../../../../client.ts";
import { artifactsOf } from "../../../model/chains/index.ts";
import { archivedDecisions } from "../decisions/archived-decisions.tsx";
import { ArchivedPlan } from "../plans/archived-plan.tsx";
import { archivedSteps } from "../plans/archived-steps.tsx";

export const iterationPhaseExtras: NonNullable<
  PlaybookViewsSpec["iterationPhaseExtras"]
> = ({ phaseId, ...props }) => {
  // The chains of the iteration already show their own steps and decisions.
  const { chains = [] } = artifactsOf(props.iteration);
  if (phaseId === "plan") {
    const { plan } = artifactsOf(props.iteration);
    return plan ? (
      <ArchivedPlan plan={plan} />
    ) : (
      archivedSteps(props.iteration, chains)
    );
  }
  if (phaseId === "discuss") return archivedDecisions(props, chains);
  return null;
};

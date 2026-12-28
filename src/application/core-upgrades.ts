/**
 * How a coding agent upgrades the data of Core. Add an entry when existing data has to change, and
 * raise the version. The entries before it stay, because a workspace can be several versions behind.
 */
import type { DataUpgrade } from "../model/index.ts";

/** The version of the data that Core stores. It does not change with every release. */
export const CORE_DATA_VERSION = 3;

/**
 * `git` is about the files in Git, and `local` about the files in `.local/` that all initiatives
 * share.
 */
export interface CoreUpgrade extends DataUpgrade {
  /** About the files in `.local/` that belong to one initiative. */
  readonly localInitiative?: string;
  /** What changes in the code of extensions. */
  readonly extensions?: string;
}

export const CORE_UPGRADES: readonly CoreUpgrade[] = [
  {
    to: 2,
    git: `
- In each initiative, rename the folder \`agents/\` to \`roles/\`. If both exist, move only the files that \`roles/\` does not have.
- In each \`initiatives/<id>/workspace.json\`, remove the field \`playbookVersion\`.
- In \`initiatives/<id>/records/<collection>/\`, a file without the fields \`collection\` and \`data\` is from an early version. Replace its content with \`{"id": <its id, or the name of the file>, "collection": "<collection>", "data": <the whole old content>, "updatedAt": <its updatedAt, or the time now>}\`.`,
    local: `
- In \`.local/signals.json\`, a signal without the field \`tasks\` needs one. It gets one task for each entry of \`items\`, in the same order: \`{"id": "<id of the signal>.<number, from 1>", "status": <see below>, "source": <see below>}\`.
  - \`source\` is the \`source\` of the item. If it has none but has \`metadata.commentId\`, use \`{"kind": "comment", "id": <the commentId>}\`. Otherwise leave the field out.
  - If the \`status\` of the signal is \`completed\`, each task has the status \`done\`, with \`agentSummary\` of the signal as \`summary\` and its \`completedAt\` as \`finishedAt\`, if the signal has them.
  - If it is \`acknowledged\`, each task has the status \`running\`, with \`claimId\` and \`claimExpiresAt\` of the signal. If the signal has no \`claimExpiresAt\`, use 30 minutes after its \`acknowledgedAt\`.
  - If it is \`pending\`, each task has the status \`ready\`.
- Delete \`.local/agents/active.json\`. It says which agents run right now, and none do.`,
    localInitiative: `
- In \`.local/agents/usage/<id>.jsonl\`, rename the field \`agentId\` to \`roleId\` in every line. Keep all lines, because the costs are calculated from them.
- In \`.local/agents/runs/<id>/\`, rename the field \`agentId\` to \`roleId\` in every \`run-*.json\`.`,
    extensions: `
- In a \`PlaybookBundle\`, \`agents\` is now \`roles\`, and the list \`agents\` in it is also \`roles\`. The list \`capabilities\` is gone, in the bundle and in each role. A role says with \`editsProjectFiles\` (true or false) if its work changes files of the project. The types are now \`Role\`, \`RoleContribution\`, and \`RoleCatalog\`.
- In \`modelKeys\`, \`getKey\` gets \`roleId\` instead of \`agentId\`.
- The field \`migrations\` of a \`PlaybookBundle\` is gone. If the stored data of a Playbook changes, raise \`dataVersion\` in its manifest or its \`playbook.yaml\`, and add an entry to \`upgrades\` with \`to\`, and with instructions in \`git\`, \`local\`, or both.`,
  },
  {
    to: 3,
    git: `
- In \`initiatives/<id>/iterations/*.json\`, rename the field \`docType\` of each page in \`pagesByPhase\` to \`pageType\`.
- In \`initiatives/<id>/pages/*.md\`, a header with the field \`docType\` and without \`type\` is from an early version. Rename the field to \`type\`.
- In \`initiatives/<id>/impact/meta.json\`, rename the field \`overallVerdict\` to \`outcome\`.
- In \`initiatives/<id>/impact/measures/*.json\`, rename the field \`metric\` to \`name\`.
- In \`initiatives/<id>/comments/*.json\`, change the \`id\` \`impact-report\` of a \`target\` to \`impact\`.`,
    local: `
- In \`.local/signals.json\`, change every signal:
  - Remove the field \`mode\`.
  - Change the \`status\` \`acknowledged\` of the signal to \`claimed\`, and rename its field \`acknowledgedAt\` to \`claimedAt\`.
  - In \`items\`, change the \`action\` \`batch-comments\` to \`comment\`, and rename \`docType\` in \`metadata\` to \`pageType\`.`,
    extensions: `
- Types: \`PageDocument\` is now \`Page\`, \`DocumentType\` is \`PageType\`, \`DocumentTemplate\` is \`PageTemplate\`, \`IterationState\` is \`PageState\`, \`ArchivedIteration\` is \`Iteration\`, \`ArchivedIterationPage\` is \`IterationPage\`, \`PhaseCompletionCriterion\` is \`CompletionCriterion\`, and \`StaleReason\` is \`DriftReason\`.
- Types of Atelier Impact: \`ImpactVerdict\` is now \`ImpactOutcome\`, \`ImpactReportDocument\` is \`StoredImpact\`, \`EvaluatedImpactReport\` is \`EvaluatedImpact\`, \`CoreImpactTelemetry\` is \`ImpactNumbers\`, \`RecordedImpactMeasure\` is \`RecordedMeasure\`, \`EvaluatedImpactMeasure\` is \`EvaluatedMeasure\`, \`HypothesisMeasure\` is \`PlanMeasure\`, and \`ImpactMeasureHint\` is \`MeasureHint\`. The type \`SignalMode\` is gone.
- Functions: \`mergeDocumentTemplates\` is now \`mergePageTemplates\`, \`resolveDocumentTemplate\` is \`resolvePageTemplate\`, \`listArchivedIterationPages\` is \`listIterationPages\`, \`toArchivedIterationPage\` is \`toIterationPage\`, \`deriveIterationStates\` is \`derivePageStates\`, \`alignArtifactsWith\` is \`reconcileArtifactsWith\`, \`evaluateImpactReport\` is \`evaluateImpact\`, and \`saveImpactReport\` is \`saveImpact\`. In \`AtelierService\`, \`flushQueuedComments\` is \`sendQueuedComments\`, and \`acknowledgeSignal\` is \`finishSignal\`. In an operation, \`align\` is \`reconcile\`.
- Values: \`BUILTIN_PLAYBOOK_BUNDLES\` is now \`EMBEDDED_PLAYBOOK_BUNDLES\`, \`BUILTIN_PLAYBOOKS\` is \`EMBEDDED_PLAYBOOKS\`, \`DEFAULT_PLAYBOOK_ID\` is \`EMBEDDED_PLAYBOOK_ID\`, \`HYPERAGENTIC_DOCUMENT_TEMPLATES\` is \`HYPERAGENTIC_PAGE_TEMPLATES\`, and \`DEFAULT_CLAIM_LEASE_MS\` is \`DEFAULT_CLAIM_MS\`.
- Fields, also in \`playbook.yaml\`: \`docType\` is now \`pageType\`, \`fromDocType\` is \`fromPageType\`, \`dependsOnDocType\` is \`dependsOnPageType\`, \`sourceDocTypes\` is \`sourcePageTypes\`, and \`targetDocTypes\` is \`targetPageTypes\`. The kind \`doc-type-progressed\` of a rule for completing a phase is \`page-type-progressed\`.
- Fields of what you read: \`iterationStates\` is now \`pageStates\`, \`staleReasons\` is \`driftReasons\`, \`freshCount\` is \`upToDateCount\`, \`impactReport\` is \`impact\`, \`verdict\` and \`overallVerdict\` of Atelier Impact are \`outcome\`, \`verdictOverridden\` is \`outcomeOverridden\`, \`telemetry\` is \`numbers\`, \`medianPickupMs\` is \`medianTimeToClaimMs\`, \`p90PickupMs\` is \`p90TimeToClaimMs\`, \`pickupMs\` is \`timeToClaimMs\`, \`driftFresh\` is \`upToDateCount\`, \`driftStale\` is \`driftedCount\`, \`metric\` of a measure is \`name\`, and its \`source\` \`auto-telemetry\` is \`calculated\`. In a search result, \`docRelPath\` is \`docsPath\`, and the kind \`doc\` is \`docs\`.
- Signals: \`emitSignal\` takes no \`mode\` any more. The status \`acknowledged\` is now \`claimed\`, \`acknowledgedAt\` is \`claimedAt\`, and \`leaseMs\` is \`claimForMs\`. Several comments in one signal have the action \`comment\` instead of \`batch-comments\`, also in \`auto\` of the roles. In a source of tasks, \`ackMeansDone\` is \`finishesWithSignal\`.
- A collection has no \`driftWeight\` any more. Nothing used it.`,
  },
];

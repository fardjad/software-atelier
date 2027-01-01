/**
 * How a coding agent upgrades the data of Core. Add an entry when existing data has to change, and
 * raise the version. The entries before it stay, because a workspace can be several versions behind.
 */
import type { DataUpgrade } from "../../../model/index.ts";

/** The version of the data that Core stores. It does not change with every release. */
export const CORE_DATA_VERSION = 11;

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
- Replace the content of \`.local/agents/active.json\` with \`{}\`. It only says which agents run now.`,
    localInitiative: `
- In \`.local/agents/usage/<id>.jsonl\`, rename the field \`agentId\` to \`roleId\` in every line. Keep all lines, because the costs are calculated from them.
- In \`.local/agents/runs/<id>/\`, rename the field \`agentId\` to \`roleId\` in every \`run-*.json\`.`,
    extensions: `
- In a \`PlaybookBundle\`, \`agents\` is now \`roles\`, and the list \`agents\` in it is also \`roles\`. The list \`capabilities\` is gone, in the bundle and in each role. A role says with \`editsProjectFiles\` (true or false) if its work changes files of the project. The type \`AgentDefinition\` is now \`Role\`, \`AgentContribution\` is \`RoleContribution\`, \`AgentCatalog\` is \`RoleCatalog\`, \`AgentSettings\` is \`RoleSettings\`, and \`AgentDefaults\` is \`RoleDefaults\`. \`Capability\` is gone.
- Values and functions for roles: \`CORE_AGENTS\` is now \`CORE_ROLES\`, \`DEFAULT_AGENT_DEFAULTS\` is \`DEFAULT_ROLE_DEFAULTS\`, \`agentCatalogOf\` is \`roleCatalogOf\`, \`autoAgentFor\` is \`autoRoleFor\`, and \`extendAgentCatalog\` is \`extendRoleCatalog\`. In \`AtelierService\`, \`listAgents\` is \`listRoles\`, and \`listAgentSettings\` is \`listRoleSettings\`.
- In \`modelKeys\`, \`getKey\` gets \`roleId\` instead of \`agentId\`.
- The field \`migrations\` of a \`PlaybookBundle\` is gone. If the stored data of a Playbook changes, raise \`dataVersion\` in its manifest or its \`playbook.yaml\`, and add an entry to \`upgrades\` with \`to\`, and with instructions in \`git\`, \`local\`, or both. With it, these are gone: \`planMigration\` and \`runPlaybookMigration\` of \`AtelierService\`, \`planWorkspaceMigration\`, \`selectPendingPlaybookMigrations\`, \`compareVersions\`, \`PlaybookMigrationStep\`, \`MigrationPlan\`, \`MigrationItem\`, \`MigrationKind\`, \`MigrationSnapshotInput\`, \`DeterministicMigrationAction\`, \`LogicalMigrationContext\`, and the field \`playbookVersion\` of an initiative.`,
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
- Types: \`PageDocument\` is now \`Page\`, \`DocumentType\` is \`PageType\`, \`CoreDocumentType\` is \`CorePageType\`, \`DocumentTemplate\` is \`PageTemplate\`, \`IterationState\` is \`PageState\`, \`DeriveIterationStatesInput\` is \`DerivePageStatesInput\`, \`ArchivedIteration\` is \`Iteration\`, \`ArchivedIterationPage\` is \`IterationPage\`, \`PhaseCompletionCriterion\` is \`CompletionCriterion\`, and \`StaleReason\` is \`DriftReason\`.
- Types of Atelier Impact: \`ImpactVerdict\` is now \`ImpactOutcome\`, \`ImpactReportDocument\` is \`StoredImpact\`, \`EvaluatedImpactReport\` is \`EvaluatedImpact\`, \`CoreImpactTelemetry\` is \`ImpactNumbers\`, \`RecordedImpactMeasure\` is \`RecordedMeasure\`, \`EvaluatedImpactMeasure\` is \`EvaluatedMeasure\`, \`HypothesisMeasure\` is \`PlanMeasure\`, and \`ImpactMeasureHint\` is \`MeasureHint\`. The type \`SignalMode\` is gone.
- Functions: \`mergeDocumentTemplates\` is now \`mergePageTemplates\`, \`resolveDocumentTemplate\` is \`resolvePageTemplate\`, \`listArchivedIterationPages\` is \`listIterationPages\`, \`toArchivedIterationPage\` is \`toIterationPage\`, \`deriveIterationStates\` is \`derivePageStates\`, \`alignArtifactsWith\` is \`reconcileArtifactsWith\`, \`evaluateImpactReport\` is \`evaluateImpact\`, and \`saveImpactReport\` is \`saveImpact\`. In \`AtelierService\`, \`flushQueuedComments\` is \`sendQueuedComments\`, and \`acknowledgeSignal\` is \`finishSignal\`. In an operation, \`align\` is \`reconcile\`.
- Values: \`BUILTIN_PLAYBOOK_BUNDLES\` is now \`EMBEDDED_PLAYBOOK_BUNDLES\`, \`BUILTIN_PLAYBOOKS\` is \`EMBEDDED_PLAYBOOKS\`, \`DEFAULT_PLAYBOOK_ID\` is \`EMBEDDED_PLAYBOOK_ID\`, \`HYPERAGENTIC_DOCUMENT_TEMPLATES\` and \`DEFAULT_DOCUMENT_TEMPLATES\` are \`HYPERAGENTIC_PAGE_TEMPLATES\`, and \`DEFAULT_CLAIM_LEASE_MS\` is \`DEFAULT_CLAIM_MS\`.
- Fields, also in \`playbook.yaml\`: \`docType\` is now \`pageType\`, \`fromDocType\` is \`fromPageType\`, \`dependsOnDocType\` is \`dependsOnPageType\`, \`sourceDocTypes\` is \`sourcePageTypes\`, and \`targetDocTypes\` is \`targetPageTypes\`. The kind \`doc-type-progressed\` of a rule for completing a phase is \`page-type-progressed\`.
- Fields of what you read: \`iterationStates\` is now \`pageStates\`, \`staleReasons\` is \`driftReasons\`, \`freshCount\` is \`upToDateCount\`, \`impactReport\` is \`impact\`, \`verdict\` and \`overallVerdict\` of Atelier Impact are \`outcome\`, \`verdictOverridden\` is \`outcomeOverridden\`, \`telemetry\` is \`numbers\`, \`medianPickupMs\` is \`medianTimeToClaimMs\`, \`p90PickupMs\` is \`p90TimeToClaimMs\`, \`pickupMs\` is \`timeToClaimMs\`, \`driftFresh\` is \`upToDateCount\`, \`driftStale\` is \`driftedCount\`, \`metric\` of a measure is \`name\`, and its \`source\` \`auto-telemetry\` is \`calculated\`. In a search result, \`docRelPath\` is \`docsPath\`, and the kind \`doc\` is \`docs\`.
- Signals: \`emitSignal\` takes no \`mode\` any more. The status \`acknowledged\` is now \`claimed\`, \`acknowledgedAt\` is \`claimedAt\`, and \`leaseMs\` is \`claimForMs\`. Several comments in one signal have the action \`comment\` instead of \`batch-comments\`, also in \`auto\` of the roles. In a source of tasks, \`ackMeansDone\` is \`finishesWithSignal\`.
- A collection has no \`driftWeight\` any more. Nothing used it.`,
  },
  {
    to: 4,
    git: `
- Each initiative gets an id that people can read. The id is the name of its folder in \`initiatives/\`. Change only ids that Atelier chose by itself, such as \`ws-1a2b3c4d\`. Make the new one from the title, such as \`payment-api\` from "Payment API". It has lowercase letters, digits, and single hyphens between them, and at most 50 characters. No other initiative in the workspace may have it.
  - If the title is \`Untitled Initiative\`, ask the user for an id.
  - The same initiative can be on several branches, and it needs the same id on all of them. It is the same one if \`createdAt\` in its \`workspace.json\` is the same. So look for it before you choose an id, and use the id that it has already:
    - In \`.local/versions.json\`, a name can end with this time. \`payment-api-20261219T185606388Z\` is the initiative \`payment-api\` with the \`createdAt\` \`2026-12-19T18:56:06.388Z\`.
    - On other branches, \`git log --all --format= --name-only -- '<path of this folder>/initiatives/*/initiative.json' | sort -u\` lists the files of initiatives that have a new id. Find the last commit of each with \`git log --all -1 --format=%H -- <file>\`, and compare \`createdAt\` in \`git show <commit>:<file>\`.
- Rename the folder of the initiative to the new id. Then rename \`workspace.json\` in it to \`initiative.json\`, and remove the field \`id\` from this file. Do not change \`createdAt\`, because it identifies the initiative.
- Leave old ids in the texts of pages, records, and comments as they are. They are history.`,
    local: `
- Everything in \`.local/\` that belongs to an initiative now has a local name instead of the id. It is \`<id>-<time>\`, and the time is \`createdAt\` of the initiative without \`-\`, \`:\`, and \`.\`, such as \`payment-api-20261219T185606388Z\`. First, make a list with the local name for each old id that occurs in \`.local/\`:
  - If you renamed the initiative above, use its new id.
  - If the old id is not in \`initiatives/\`, somebody upgraded the initiative on another machine, or it is on another branch. Find its \`createdAt\` in Git: \`git log --all -1 --format=%H -- '<path of this folder>/initiatives/<old id>/workspace.json'\` shows the last commit with this file. Read the file with \`git show <commit>:<file>\`, or with \`git show <commit>^:<file>\` if this commit renamed or deleted it. If an initiative in \`initiatives/\` has the same \`createdAt\`, use its id. Otherwise, use the old id. Atelier changes it later if that is necessary.
  - If Git does not know the old id at all, leave its data as it is, and tell the user.
- Rename the folders \`.local/initiatives/<old id>\` and \`.local/agents/runs/<old id>\`, and the files \`.local/agents/usage/<old id>.jsonl\`.
- In \`.local/signals.json\`, \`.local/inbox.json\`, and \`.local/agents/external.json\`, rename the field \`initiativeId\` of each entry to \`initiative\`, and use the local name as its value. If a signal has no \`initiativeId\`, it belongs to the initiative with the comment that is its \`source\`. If an entry of the inbox has none, it belongs to the initiative of the signal in its \`signalId\`. If there is only one initiative, use that one. Otherwise ask the user.
- Replace the content of \`.local/agents/active.json\` with \`{}\`. It only says which agents run now.
- In \`.local/agents/personal.json\`, the keys at the top are old ids. Replace them with local names.
- Replace the content of \`.local/state.json\` with \`{"openInitiative": "<local name>"}\`, for the initiative that \`activeInitiativeId\` named.
- In \`.local/agents/changes/\`, delete each \`initiative-<old id>.index\`. For each task in \`.local/signals.json\` with the status \`running\`, add the field \`"initiativeId": "<old id>"\` to \`claims/<claimId of the task>.json\`. Otherwise, all pages and records look changed by that task. Leave \`tasks/\` as it is, because the old ids there are paths in saved states of Git.
- The names of keys and logins in the password store of the system changed too, and nothing converts them. Do not read them. Tell the user to enter the keys for models and the logins for MCP servers again in Agents > Connections, and that these old entries of the service \`software-atelier\` can be deleted: \`<old id>\`, \`<old id>/<role>\` if a role had a key of its own, and names that start with \`<old id>/mcp/\`.
- External agents listen for one initiative, so they need its new id. Tell the user to connect them again with the prompt from the page Agents, or to use \`--initiative <new id>\` in the command that they had.`,
    extensions: `
- Types: \`WorkspaceConfig\` is now \`Initiative\`, \`WorkspaceSnapshot\` is \`InitiativeSnapshot\`, \`SearchableWorkspaceSnapshot\` is \`SearchableInitiative\`, \`WorkspaceValidationInput\` is \`ValidationInput\`, \`WorkspaceValidationSummary\` is \`ValidationSummary\`, and \`WorkspaceValidationReport\` is \`ValidationReport\`.
- Functions: \`evaluateWorkspaceValidation\` is now \`evaluateValidation\`, and \`searchWorkspace\` is \`searchInitiative\`. In \`AtelierService\`, \`getConfig\` is \`getInitiative\`, \`updateConfig\` is \`updateInitiative\`, \`switchInitiative\` is \`openInitiative\`, and \`validateWorkspace\` is \`validateInitiative\`. \`ensureInitialized\` is gone, because Atelier does not create an initiative by itself any more. \`FilesystemWorkspaceRepository\` is now \`FilesystemRepository\`, and the methods of a \`WorkspaceRepository\` changed in the same way.
- Fields: \`config\` of a snapshot, and of the state that an operation reads, is now \`initiative\`. \`activeInitiativeId\` of a snapshot is \`initiative.id\`.
- The route \`/api/initiatives/<id>/activate\` is now \`/api/initiatives/<id>/open\`.`,
  },
  {
    to: 5,
    local: `
- In \`.local/signals.json\`, a signal now has only one list, \`tasks\`. Change every signal, also the finished ones. The entry of \`items\` at a position belongs to the task at the same position:
  - Copy these fields of the item to its task: \`action\`, \`phase\`, \`target\`, \`message\`, \`metadata\`, \`source\`, \`thread\`, \`execution\`, \`announces\`, \`forExternalAgent\`, and \`autoRule\`. Its field \`agent\` becomes \`chosenAgent\` in the task, because it is the agent that the user chose. The field \`agent\` of the task stays as it is.
  - If \`metadata\` has a \`commentId\`, the task needs the \`source\` \`{"kind": "comment", "id": <the commentId>}\`, unless it has a source already. Then remove \`commentId\` and \`commentStatus\` from \`metadata\`, and remove \`metadata\` if it is empty.
  - Change the action \`update-downstream\`. It becomes \`check-measures\` if the message asks to verify measures, \`update-page\` if \`metadata\` has a \`templateActionId\` or if the message asks to merge pages or to fix problems of the validation, and \`reconcile\` otherwise.
  - If no task of a signal has a \`finishedAt\`, but the signal has a \`completedAt\`, use that time in its tasks with the status \`done\`, \`failed\`, or \`closed\`. In the same way, use \`agentSummary\` as \`summary\` if no task has one, and copy \`waitedMs\` to the first task if no task has it.
  - Remove \`items\`, \`status\`, \`claimId\`, \`claimExpiresAt\`, \`completedAt\`, \`agentSummary\`, and \`waitedMs\` from the signal itself. Atelier calculates them from the tasks. Keep these fields in the tasks.
  - A task with the action \`migrate\` asks for the old kind of upgrade, and nobody may do it any more. If its status is \`ready\`, \`running\`, or \`waiting\`, change the status to \`closed\`, remove \`claimId\` and \`claimExpiresAt\`, set \`summary\` to \`The upgrade of the workspace replaced this.\`, and set \`finishedAt\` to the time now. If it is \`failed\`, or \`closed\` with \`skipped\`, change the status to \`closed\` and remove \`skipped\`, so that nobody can send it again, but keep its \`summary\` and \`finishedAt\`. Do not delete any of these signals. In those that are \`done\`, only change the fields as described above.`,
    extensions: `
- Signals: \`SignalItem\` is now \`NewTask\`, and it has \`chosenAgent\` instead of \`agent\`. \`emitSignal\` gets \`tasks\` instead of \`items\`, also in the browser and in \`POST /api/signals\`. A signal has no \`items\` any more, because each of its \`tasks\` has these fields too. A claimed task has \`id\` instead of \`taskId\`. What belongs to a comment has it as \`source\` instead of a \`commentId\` in \`metadata\`.
- The \`status\` of a signal is \`ready\` instead of \`pending\`, and \`done\` instead of \`completed\`. Its \`completedAt\` is now \`finishedAt\`, and \`agentSummary\` is \`summary\`. In the numbers of Atelier Impact, \`completedSignalsTotal\` is \`doneSignalsTotal\`. The data of an initiative contains only its own signals.
- The action \`update-downstream\` is gone, also in \`signalAction\` of a page template, in \`playbook.yaml\`, and in \`auto\` of the roles. Use \`reconcile\` to reconcile a page or a record, \`update-page\` for the button of a page template and other changes of pages, and \`check-measures\` for the measures of Atelier Impact.
- Functions: in \`AtelierService\`, \`claimNextPendingSignal\` is now \`claimNextSignal\`. In the model, \`updateTasks\` is \`withTasks\`, and \`taskSourceOf\` is gone, because each task has its \`source\`. A \`TaskDelivery\` has the earlier comments in \`thread.earlier\` instead of \`conversation\`. In the browser, \`WithAgentChoice\` gives its children \`chosenAgent\` instead of \`agent\`.
- Ids: each extension has one id for its command, its routes, and messages. It is the id of its Playbook, the \`id\` that \`server.ts\` exports, or the name of its folder. If \`id\` and the id of the Playbook differ, remove \`id\`. The id cannot be the name of a command of Atelier, such as \`page\`. An operation cannot be called \`record\`, \`template\`, or \`phase\`, and a route of an extension cannot start with \`records\`, \`operations\`, \`templates\`, or \`phases\`.
- Routes: every route for the content of an initiative names it, and the header \`X-Atelier-Initiative\` is gone. \`/api/ext/<id>/…\` is now \`/api/initiatives/<initiative>/playbooks/<id>/…\` for a Playbook, and \`/api/initiatives/<initiative>/extensions/<id>/…\` for an extension that has none of its own or that sets \`extendsPlaybookId\`. \`/api/records/<collection>\` is \`records/<collection>\` below the route of the Playbook. \`/api/snapshot\` and \`/api/config\` are \`/api/initiatives/<initiative>\`, \`/api/comments/flush\` is \`/api/initiatives/<initiative>/comments/send\`, and \`/api/role-settings/<role>\` is \`/api/initiatives/<initiative>/roles/<role>/settings\`. Others keep their name after \`/api/initiatives/<initiative>\`, such as \`/pages\` and \`/signals\`.
- In a phase of a Playbook, \`frontPage\` is now \`cover\`, and its type \`PhaseFrontPageSpec\` is \`PhaseCoverSpec\`.
- In \`server.ts\`, \`export const namespace\` is now \`export const id\`. What \`registerRoutes\` gets as \`namespace\` is now \`id\` as well. \`mountNamespacedExtensionRoutes\` and \`registerWorkspaceServerExtensions\` are gone, and \`validateExtensionNamespace\` is gone.
- In the browser, \`extensionApiUrl("<id>", path)\` is now \`contributorUrl({ playbook: "<id>" }, path)\`, or \`{ extension: "<id>" }\` for an extension without a Playbook of its own, also if its \`playbook.yaml\` has \`extendsPlaybookId\`. \`listRecords\`, \`upsertRecord\`, and \`deleteRecord\` get the same first argument. \`fetch\` does not add the initiative to other addresses any more, so use \`contributorUrl\` for each route of an extension.
- Commands in the texts and in the scripts of an extension: \`atelier --help\` lists the new ones, and \`atelier <id> --help\` those of the extension.`,
  },
  {
    to: 6,
    git: `
- A placeholder in a page now has three parts: \`[[<id>:<kind>:<name>]]\`. The first one is the id of the Playbook or the extension that shows it. Look at the \`body\` of each page, in \`initiatives/<id>/pages/*.md\` and in \`pagesByPhase\` of \`initiatives/<id>/iterations/*.json\`. If a line there has only a placeholder with two parts, such as \`[[diagram:login]]\`, and is not in a block of code, add the id in front:
  - Use the id that the Playbook of the initiative has after the whole upgrade, as listed above. For example, \`[[block:phase-questions]]\` becomes \`[[hyperagentic:block:phase-questions]]\`.
  - If an extension in \`extensions/\` registers this kind in \`inlineEmbeds\`, or a block with this name in \`blocks\` of its \`client.tsx\`, use the id of the extension. That is the \`id\` in its \`playbook.yaml\`, or the \`namespace\` or \`id\` that its \`server.ts\` exports, or else the name of its folder.
  - Leave all others as they are, such as those in code, in tables, and in the middle of a sentence. They are examples, and Atelier never showed anything there.
- Do not change \`updatedAt\` of a page. Records and comments stay as they are.`,
    extensions: `
- Placeholders, also in the texts and templates of an extension: \`[[<kind>:<name>]]\` is now \`[[<id>:<kind>:<name>]]\`, with the id of the Playbook or the extension that shows it. Names in \`blocks\` of a page template stay as they are. They are blocks of the extension or the Playbook that the template is from, or else of the Playbook of the initiative.
- In \`client.tsx\`, \`inlineEmbeds\` is now \`placeholders\`. Remove \`id\`, because the client gets the same id as the server. Remove \`playbookId\` as well, unless the extension has \`views\` but no Playbook of its own and no \`extendsPlaybookId\`.
- Functions in the browser: \`registerPlaybookClient\` gets \`{ id, playbookId }\` first. \`registerBlocks\` gets the id of the extension first, and its second name \`registerCustomBlocks\` is gone. \`registerInlineEmbed(kind, render)\` is now \`registerPlaceholders(id, { [kind]: render })\`. \`resolveCustomBlock(name)\` is \`resolveBlock(id, name)\`, \`resolveInlineEmbed(kind)\` is \`resolvePlaceholder({ playbook: id, kind })\`, \`listRegisteredSidebarViews\` is \`listSidebarViews\`, and \`flushComments\` is \`sendQueuedComments\`. \`listRegisteredCustomBlocks\` and \`listRegisteredInlineEmbeds\` are gone. An extension does not have to call the functions that register something, because Atelier does that with everything that \`client.tsx\` exports.
- Types in the browser: \`CustomBlockRenderer\` is now \`BlockRenderer\`, \`CustomBlockRenderProps\` is \`BlockRenderProps\`, \`InlineEmbedRenderer\` is \`PlaceholderRenderer\`, and \`InlineEmbedRenderProps\` is \`PlaceholderRenderProps\`.
- A Playbook has to bring three screens in \`views\` of its \`client.tsx\`: \`initiativeHome\` for the overview of an initiative, \`phaseCover\` for the cover of a phase, and \`impactView\` for Atelier Impact. Core has no plain ones any more, and says which one is missing. The guide \`docs/user/how-to/extend-atelier.md\` has an example of all three. A Playbook exports a \`PlaybookClient\`, and an extension without one still a \`WorkspaceClientExtension\`. An extension that adds to an existing Playbook does not need the screens.
- \`ImpactReportView\` is gone, with \`ImpactReportViewProps\`. Build the screen from its parts, such as \`MeasureList\`, \`MeasureEditor\`, \`MeasureScore\`, \`ImpactTiles\`, and \`ClaimTimeChart\`. \`ImpactTelemetryTile\` is now \`ImpactTile\`.
- Remove \`source\` from a \`Playbook\` and a \`PageTemplate\`. What you read has \`playbook\` instead, with the id of the Playbook or the extension that it is from. Roles, page templates, pages, operations, collections, and the tasks of signals have this field, unless they are from Core.
- If a Playbook sends signals with actions of its own, list these in \`signalActions\` of its \`PlaybookBundle\`. Those in \`signalAction\` of its page templates are known already.
- Validation: \`extraValidators\` is now \`playbookValidators\`, a list of \`{ playbook, validate }\`. Each issue in a \`ValidationReport\` says in \`foundBy\` who found it, \`core\` or an id. A validator does not set this. The \`validators\` of an extension with \`extendsPlaybookId\` now run too.
- Operations are tools of the built-in agents, and their names start with the id of the Playbook or the extension. \`atelier_incorporate_decision\` is now \`hyperagentic_incorporate_decision\`. Change this in the instructions of roles. Tools of Core still start with \`atelier_\`.
- The ids \`core\` and \`atelier\` are not allowed for a Playbook or an extension.
- The embedded Playbook: \`DEFAULT_HYPERAGENTIC_PLAYBOOK\` is now \`HYPERAGENTIC_PLAYBOOK\`, \`DEFAULT_PAGE_TEMPLATES\` is \`HYPERAGENTIC_PAGE_TEMPLATES\`, and the type \`DiscoverySource\` is \`Source\`.
- Other types: \`ArchiveCloseContext\` is now \`IterationCloseContext\`, \`ArchiveCloseResult\` is \`IterationCloseResult\`, and \`WorkspaceServerExtensionContext\` is \`PlaybookServerContext\`. The result of \`discoverWorkspaceExtensions\` has no \`serverModules\` any more, but each of its \`entries\` has a \`serverModule\`. \`saveKnownTools\` of \`AtelierService\` is now \`changeKnownTools\`, \`readAnswer\` is \`readAnswers\`, and \`workspaceDirName\` of a \`ClientSnapshot\` is gone.`,
  },
  {
    to: 7,
    git: `
- An address of the browser now names its initiative. In \`initiatives/<id>/\`, change addresses that start with \`/pages/\`, \`/phases/\`, \`/views/\`, \`/archive\`, \`/impact\`, or \`/agents\`. Put \`/initiatives/<id>\` in front, and change \`/archive\` to \`/iterations\`. For example, \`/archive/iter-1/pages/goals#scope\` becomes \`/initiatives/<id>/iterations/iter-1/pages/goals#scope\`. Addresses that start with \`/docs\` stay.
  - \`/pages/<page>\` can lead to a page that is only in an iteration now. If \`pages/<page>.md\` does not exist, use \`/initiatives/<id>/iterations/<iteration>/pages/<page>\`, with the iteration that has this \`slug\` in its \`pagesByPhase\`. If there are several, use the one with the highest \`number\`. If there is none, only put \`/initiatives/<id>\` in front.
  - Change the links in \`pages/*.md\`, in the \`body\` of the pages in \`iterations/*.json\`, and in \`records/\`, such as \`[Agents](/agents)\`. Leave an address that is not the target of a link, such as an example in a table or in code. Files and routes, such as \`.atelier/initiatives/<id>/pages/\` and \`/api/…\`, are not addresses of the browser.
  - In \`comments/*.json\`, change every \`urlPath\` by the same rules, also the one for pages that are only in an iteration. There, \`/\` becomes \`/initiatives/<id>\`.
- In \`comments/*.json\`, a part of the screen can have a new name. Change it in every \`selector\` and \`containerComponent\`: \`template-document-view\` to \`page-view\`, \`iterations-history-view\` to \`iterations-view\`, \`iterations-history-nav\` to \`iterations-nav\`, \`impact-report-nav\` to \`impact-nav\`, \`confirm-absorb-btn\` to \`confirm-primary-btn\`, and \`discovery-sources-view\` to \`sources-view\`.
- Commands of the CLI have new names. Change the old ones in \`pages/*.md\`, in \`systemInstructions\` and \`additionalInstructions\` in \`roles/*.json\`, and in records that still apply: the plan, open questions, decisions that are not replaced, and diagrams. Answered questions, iterations, and results of finished steps stay, because they tell what happened. Also leave a text that is about the old names, such as a table that compares them with the new ones.
  - Pages: \`list-pages\`, \`get-page\`, \`upsert-page\`, \`patch-page\`, and \`delete-page\` are \`page list\`, \`page get\`, \`page upsert\`, \`page patch\`, and \`page delete\`. \`scaffold-docs\` is \`page scaffold\`, and \`context --for <id>\` is \`artifact get <id>\`.
  - Records: \`record <list|get|upsert|delete> --collection <name>\` is \`<playbook> record <list|get|upsert|delete> <name>\`, with the id that the Playbook of the initiative has after the whole upgrade, as listed above. For the embedded Playbook that is \`hyperagentic\`. An \`--id\` after \`get\` or \`delete\` has no flag any more. For example, \`atelier record upsert --collection report --id default --json …\` is \`atelier hyperagentic record upsert report --json …\`. The plan and the report need no id, so \`record get default --collection plan\` is \`hyperagentic record get plan\`.
  - Operations of a Playbook: \`operation run <name>\` is \`<playbook> <name>\`, and \`operation describe <name>\` is \`<playbook> <name> --help\`. Those of Core, such as \`apply-change-set\`, stay.
  - Initiatives: \`list-initiatives\`, \`new-initiative\`, and \`use-initiative\` are \`initiative list\`, \`initiative create\`, and \`initiative open\`. \`update-config\` is \`initiative update\`, and \`snapshot\` is \`initiative get\`.
  - Signals: \`ack\`, \`renew\`, and \`release\` are \`signal finish\`, \`signal renew\`, and \`signal release\`, and \`--lease\` is \`--claim-for\`. \`overview\` is \`result list\`, and \`result <step>\` is \`result get <step>\`.
  - Others: \`archive close\` is \`iteration close\`. \`list-iterations\` and \`archive list\` are \`iteration list\`. \`impact-report\` and \`save-impact-report\` are \`impact get\` and \`impact save\`. \`list-playbooks\` is \`playbook list\`, and \`list-templates\` is \`<playbook> template list\`. \`agents tools\` and \`agents set-tools\` are \`role tools\` and \`role set-tools\`. \`agents list\` is \`role list\` for the roles, and \`agent list\` for external agents. \`export-static\` is \`export\`. \`migrate\` is gone.
- Do not change \`updatedAt\` of a page.`,
    local: `
- In \`.local/signals.json\`, change every \`urlPath\` in the same way as in the comments. The \`initiative\` of a signal is a local name, such as \`shop-20261219T185606388Z\`. The address only has the id in it, such as \`/initiatives/shop\`. Change the names of parts of the screen as well.
- In \`.local/signals.json\`, change the old commands and addresses in the \`message\` of tasks that are \`ready\`, \`running\`, or \`waiting\`, as in the pages.
- In \`.local/agents/personal.json\`, change the old commands in the same two fields, if a role has them.`,
    extensions: `
- Addresses: a link in the texts of an extension names the initiative too, such as \`/initiatives/<initiative>/views/decisions\`. In the browser, use the component \`InitiativeLink\`, which adds the initiative that the tab shows: \`<InitiativeLink path="/views/decisions">\`.
- In the browser, \`onOpenArchive\` is now \`onOpenIterations\` and \`archiveStageExtras\` is \`iterationPhaseExtras\`.
- Commands in the texts of an extension: use the names from the list above.`,
  },
  {
    to: 8,
    git: `
- The \`checks\` in a \`result\` of a plan step, in \`initiatives/<id>/records/plan/\`, belong to the Hyperagentic Playbook. Leave them as they are.`,
    local: `
- In \`.local/signals.json\`, in every task, rename the field \`source\` to \`origin\` and the field \`execution\` to \`series\`. If its \`result\` has a list \`checks\`, move it to \`resultFields\`: \`{"checks": <the list>}\`.
- In \`.local/agents/runs/<id>/\`, rename the field \`source\` to \`origin\` in every \`run-*.json\`, and in every entry of the kind \`task\` in every \`run-*.jsonl\`.
- In \`.local/agents/runs/<id>/\`, in every \`run-*.jsonl\`, change the entry kind \`question\` to \`request\`, and an entry of the kind \`helper\` uses the field \`request\` in place of \`question\`.`,
    extensions: `
- Atelier Impact now exposes only \`numbers\`. For Playbooks other than Hyperagentic, follow their instructions to move \`initiatives/<id>/impact/\` into their own records and archive \`impactSummary\` in their iteration artifacts. Without instructions, leave those files intact and tell the user which initiatives still need conversion. Never discard unknown data.
- Replace \`impact save\`, \`saveImpact\`, \`recordedMeasureIds\` and the \`measures-recorded\` settle rule with Playbook records and record-based rules. Core no longer provides \`ImpactOutcome\`, \`MeasureStatus\`, \`RecordedMeasure\`, \`StoredImpact\`, \`EvaluatedMeasure\`, \`MeasureHint\`, \`MeasureList\`, \`MeasureEditor\`, \`MeasureScore\`, \`CheckMeasuresButton\`, or \`OutcomeBadge\`.
- Task origins: \`TaskSource\`, \`SourceResult\`, \`SourceOverview\`, and \`TaskSourceHandler\` are now \`TaskOrigin\`, \`OriginResult\`, \`OriginOverview\`, and \`TaskOriginHandler\`. The field \`taskSources\` of a \`PlaybookBundle\` is \`taskOrigins\`. Tasks and results use \`origin\` and \`originId\` in place of \`source\` and \`sourceId\`, \`series\` and \`afterSeries\` in place of \`execution\` and \`afterExecution\`, and \`resultFields\` in place of \`checks\`. \`CheckResult\` is gone from Core: a task origin declares \`resultFields\`, which decide what an agent is told, what it reports, and what refuses a result. \`TaskNeeds\` has no \`checks\` any more, and what a delivered task has in \`resultFields\` is the text for its agent. The methods \`listSourceOverview\`, \`readSourceChanges\`, \`listUnfinishedSources\`, and \`findOpenExecution\` of \`AtelierService\` are \`listOriginOverview\`, \`readOriginChanges\`, \`listUnfinishedOrigins\`, and \`findOpenSeries\`.
- Awaited records: a \`PlaybookBundle\` no longer has \`questions\` or \`isRecordSettled\`. It has \`awaitedRecords\`, one entry for each collection, with \`isSettled\` and, for a collection in which agents ask the user, \`create\`, \`read\`, \`reply\`, and \`replyText\`. \`QuestionSupport\` and \`AskedQuestion\` are gone. What an agent asks the user is a \`UserRequest\`, and the reply is a \`UserReply\`. The method \`answerQuestion\` of \`AtelierService\` is \`reply(collection, id, reply)\`; \`ask\` takes \`userRequest\` and returns \`userRequest\`; the fields \`question\` of the agent protocol and tools are \`request\`; and the run-history entry kind \`question\` is \`request\`.
- Server routes: \`AtelierService\` is removed. Destructure \`atelier\`, not \`service\`, from \`PlaybookServerContext\`. Use \`atelier.getSnapshot()\` to list pages or records, and \`atelier.runOperation("apply-change-set", ...)\` to save a page. For methods outside the new interface, use the public commands, routes, or operations instead.
- Libraries and storage: call \`createAtelier(repo, events, options)\` from \`software-atelier\`. The app and server factories now take \`repo\` and \`events\` instead of \`service\`; pass Playbook bundles in \`atelierOptions.playbooks\`. \`FilesystemRepository\` implements the storage ports; \`WorkspaceRepository\` is no longer exported. \`FilesystemRepository.getSnapshot()\` no longer includes impact; use \`Atelier.getSnapshot()\` for it.
- Imports: take \`Atelier\` and \`InitiativeSnapshot\` as types from \`software-atelier/application\` and \`recordAnchor\` from \`software-atelier/model\`.`,
  },
  {
    to: 9,
    git: `
- The name of a role now starts with the id of the Playbook or the extension that brings it, such as \`translations.translator\` for the role \`translator\` of the extension \`translations\`. The role \`assistant\` is of Core and stays. A Playbook has instructions of its own for its roles. For each role that an extension in \`extensions/\` brings, change the name in these files and fields, and nowhere else:
  - In \`initiatives/<id>/roles/\`, rename the file, such as \`translator.json\` to \`translations.translator.json\`.
  - In \`initiatives/<id>/comments/\`, change \`agent\` and \`handledBy\`, also in replies.
  - In records in which a Playbook saves the name of a role, such as \`role\` of a plan step, change it as well.
- Do not change \`updatedAt\` of a record.`,
    local: `
- For the same roles of extensions: change \`agent\` and \`chosenAgent\` of the tasks in \`.local/signals.json\`, also in their \`thread\`, \`roles\` in \`.local/agents/external.json\`, also in \`before\`, and \`roleId\` in \`.local/agents/usage/*.jsonl\` and in every \`.local/agents/runs/*/run-*.json\`.
- Leave \`.local/agents/personal.json\` as it is. Atelier renames the roles there itself, together with the model keys in the password store.`,
    extensions: `
- Roles: Atelier puts the id of the Playbook or the extension in front of the \`id\` of each role, as in \`translations.translator\`. Leave \`id\` short in \`roles\`, and it cannot contain a dot any more. In \`auto\`, in \`needs\` of a task origin, and in \`chosenAgent\` of a task, the short name still works. It means the role of the extension itself first, and then the one of the Playbook.
- What Atelier gives to an extension has the whole name, such as \`role\` of a saved record, \`roles\` in a validator, and \`roleId\` in \`getKey\` of \`modelKeys\`. Compare with that.
- Two extensions can now have a role with the same \`id\`.
- \`extendRoleCatalog\` gets the id of the Playbook or the extension as its third argument.
- \`createAtelierApp\` and \`mountContributorRoutes\` are gone. Use \`createAtelierAppWithExtensions\` or \`startAtelierServer\`, which add the routes of every Playbook and extension.
- Routes and operations can say what somebody needs for them: \`router.post("/path", needs("write"), handler)\` with \`needs\` from what \`registerRoutes\` gets, and \`permission: "write"\` in an operation. Without that, a route to read needs \`read\`, and everything else needs \`send-work\`. Look at each route and operation, and add what fits.`,
  },
  {
    to: 10,
    local: `
- From this version on, people sign in, and a task without a sender waits until somebody sends it again. In \`.local/signals.json\`, add \`"beforeLogin": true\` to every task in \`tasks\` that has no \`sender\`, also to finished ones, because work can still follow from them. Atelier then treats it as sent by the admin of this machine. Change nothing else, and never add a \`sender\`.`,
    extensions: `
- The server always asks who somebody is, so the permissions of routes and operations count from now on. In the code for the browser, show a button only if \`mayDo("<permission>")\` from \`software-atelier\` allows it.
- A role that names no \`sets\` starts with the permission set "Edit". It can then change pages and records, and cannot send work, accept a decision, or close a problem. If a role needs more or less, name its sets in \`sets\`, and tell the user.
- A program that starts the server with \`startAtelierServer\` or \`createAtelierAppWithExtensions\` gets \`signInLinks\` from it. Show the user a link that it makes, because nobody gets in without one.`,
  },
  {
    to: 11,
    extensions: `- Atelier Impact is no screen of Core any more. Remove \`impactView\` and \`impactBadge\` from \`views\` in \`client.tsx\`, and \`highLeveragePhases\` from the Playbook. \`initiativeHome\` gets no \`onOpenImpact\`. A Playbook that showed something of its own there can add a view to \`sidebarViews\`.
- \`ImpactTiles\`, \`ImpactTile\`, \`impactTilesOf\`, \`PhaseCommentsChart\`, \`ClaimTimeChart\`, \`evaluateImpact\`, \`EvaluatedImpact\`, \`ImpactEvaluationInput\`, \`ImpactNumbers\`, \`PhaseReviewBucket\`, and \`SignalLatencyPoint\` are gone. So are the command \`impact get\`, the address \`/impact\`, and \`impact\` in the data of an initiative. Calculate what you need from its \`comments\`, \`signals\`, and \`drift\`.
- Closing an iteration is archiving now, and chains that are not ready can be archived with a reason. \`onCloseIteration\` in \`archive\` of a Playbook is \`onArchive\`, next to \`checkRecordSave\`, and gets more: the \`drift\`, the \`openTasks\`, who archives, and what is \`unready\` with the \`basis\`. Check those before the first change, and return the \`basis\`. \`IterationCloseContext\` is \`ArchiveContext\`, and \`IterationCloseResult\` is \`ArchiveResult\`.
- In the groups of \`groupPages\`, \`gap\` is \`missing\`, a list of everything that is missing with the first thing to do at the start.
- \`closeIteration(summary, pages)\` from \`software-atelier/client\` is \`archivePages({ summary, pages, reasons })\`, and the use case \`CloseIteration\` is \`Archive\`. The command \`iteration close\` is \`page archive\`: name pages instead of \`--add\`. The route \`iterations/close\` is \`archive\`.
- Pages can come back from an iteration. If your \`onArchive\` deletes records or saves \`artifacts\`, add \`onUnarchive\` next to it, which restores them with \`restoreRecord\`. If some pages only make sense together, return them from \`archive.groups(iteration)\`. \`computeExtraEdges\` also gets the \`iterations\`.
- A view of \`sidebarViews\` gets \`onArchive\` instead of \`onCloseIteration\`. It takes the slug of a page to select, or nothing for everything that is settled. \`iterationExtras\` also gets \`unarchive(slug)\`, which returns what a button does, or null if there should be none.
- A Playbook can say what goes with a page that somebody deletes, with \`onDeletePages\` next to \`onArchive\`. The method \`deletePage(slug)\` of \`savePage\` is \`deletePages({ pages })\` of the use case \`DeletePages\`, and the route \`DELETE pages/<slug>\` is \`POST delete-pages\`. With \`--format json\`, \`page delete\` prints \`pages\` and \`effects\` instead of \`slug\`. \`checkRecordDelete\` also gets the \`comments\`.`,
  },
];

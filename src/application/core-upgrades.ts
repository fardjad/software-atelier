/**
 * How a coding agent upgrades the data of Core. Add an entry when existing data has to change, and
 * raise the version. The entries before it stay, because a workspace can be several versions behind.
 */
import type { DataUpgrade } from "../model/index.ts";

/** The version of the data that Core stores. It does not change with every release. */
export const CORE_DATA_VERSION = 2;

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
];

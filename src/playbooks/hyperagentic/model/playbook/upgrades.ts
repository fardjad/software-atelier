import type { DataUpgrade } from "../../../../model/index.ts";
import { sourceBlockUpgrade, sourceExtensionUpgrade } from "../chains/index.ts";
import {
  decisionLockUpgrade,
  decisionReversalUpgrade,
} from "../decisions/index.ts";
import { impactPageUpgrade, measureTaskUpgrade } from "../impact/index.ts";
import {
  archivedAssessmentUpgrade,
  assessmentRecordUpgrade,
  measureRecordUpgrade,
  planMeasureNameUpgrade,
  planRoleUpgrade,
} from "../plans/index.ts";

/** How a coding agent upgrades the data of this Playbook. Entries for older versions stay. */

export const HYPERAGENTIC_DATA_VERSION = 8;

export const HYPERAGENTIC_UPGRADES: readonly DataUpgrade[] = [
  {
    to: 2,
    git: `
${planRoleUpgrade}
- In \`initiatives/<id>/roles/\`, rename \`scout.json\` to \`researcher.json\`. The role \`engineer\` is new for initiatives in which hard code steps were work of the architect. That is so if there is no \`engineer.json\` and the version of Atelier that ran here last had no role \`engineer\`, such as 0.2.0. Its command \`agents list\` shows its roles. In that case, copy \`architect.json\` to \`engineer.json\`, if it exists. Otherwise, copy nothing, because the engineer has settings of its own already.
- In \`initiatives/<id>/comments/\`, change the value \`scout\` of the fields \`agent\` and \`handledBy\` to \`researcher\`, also in replies.`,
    local: `
- In \`.local/agents/personal.json\`, under the id of the initiative, rename \`scout\` to \`researcher\`. If the role \`engineer\` is new for this initiative, and there is an \`architect\` but no \`engineer\`, add \`engineer\` with the same values. The role is new if two things are true: the version of Atelier that ran on this machine last had no role \`engineer\`, such as 0.2.0, and the initiative had no \`engineer.json\` before its upgrade. Look for that file in your copy, where its folder can still be called \`agents/\`, or, if the data in Git was upgraded already, in the last commit before that. If the role is not new, add nothing. The engineer then uses the shared settings, and a copy would change its model and its costs.
- In \`.local/signals.json\`, in the signals with the \`initiativeId\` of the initiative, change the value \`scout\` of the fields \`agent\` and \`chosenAgent\` to \`researcher\`. Look at each task and at its \`thread\`.
- In \`.local/agents/usage/<id>.jsonl\`, change the \`roleId\` \`scout\` to \`researcher\`.
- In \`.local/agents/runs/<id>/\`, change the \`roleId\` \`scout\` to \`researcher\` in every \`run-*.json\`. In every \`run-*.jsonl\`, change entries of the kind \`scout\` to the kind \`helper\`, and add \`"name": "Researcher"\` to them.
- Leave the names of instances, such as \`scout-1\`, as they are. They are history.`,
  },
  {
    to: 3,
    git: `
${decisionReversalUpgrade}
${planMeasureNameUpgrade}
- In \`initiatives/<id>/pages/*.md\`, change the \`type\` \`hypotheses-measures\` in the header to \`solution-measures\`. In \`initiatives/<id>/iterations/*.json\`, change the same value of \`pageType\`.`,
  },
  {
    to: 4,
    git: `
- In \`initiatives/<id>/initiative.json\`, change the \`playbookId\` \`hyperagentic-software\` to \`hyperagentic\`.
- In \`extensions/\`, change \`hyperagentic-software\` to \`hyperagentic\` as well, for example in \`extendsPlaybookId\` and in routes that start with \`/api/ext/hyperagentic-software/\`.`,
  },
  {
    to: 5,
    git: `
${sourceBlockUpgrade}
${sourceExtensionUpgrade}`,
  },
  {
    to: 6,
    git: `
${measureRecordUpgrade}
${assessmentRecordUpgrade}
${archivedAssessmentUpgrade}`,
    local: `
${decisionLockUpgrade}`,
  },
  {
    to: 7,
    git: `
- The roles of this Playbook now start with its id: \`architect\`, \`researcher\`, \`editor\`, \`engineer\`, \`implementer\`, and \`reviewer\` are \`hyperagentic.architect\`, \`hyperagentic.researcher\`, \`hyperagentic.editor\`, \`hyperagentic.engineer\`, \`hyperagentic.implementer\`, and \`hyperagentic.reviewer\`. \`assistant\` stays, because it is a role of Core. Change only the fields and files below. The same words also appear in texts, in the ids of instances such as \`editor-1\`, and as ids of the options of a question, and all of those stay.
  - In \`initiatives/<id>/roles/\`, rename the files, such as \`editor.json\` to \`hyperagentic.editor.json\`.
  - In \`initiatives/<id>/records/plan/\`, change \`role\` of each step, in \`steps\` and in \`archivedSteps\`.
  - In \`initiatives/<id>/comments/\`, change \`agent\` and \`handledBy\`, also in replies.
  - In \`initiatives/<id>/records/grillings/\`, change \`agent\` and \`freshAgent\`.
- Do not change \`updatedAt\` of a record.`,
    local: `
- In \`.local/signals.json\`, in the signals with the \`initiativeId\` of the initiative, change the same names in \`agent\` and \`chosenAgent\` of each task, and in \`agent\` of its \`thread\`.
- In \`.local/agents/external.json\`, in the agents with the \`initiativeId\` of the initiative, change the same names in \`roles\`, also in \`before\`.
- In \`.local/agents/usage/<id>.jsonl\` and in every \`.local/agents/runs/<id>/run-*.json\`, change \`roleId\`.
- Leave \`.local/agents/personal.json\` as it is. Atelier renames the roles there itself, together with the model keys in the password store.`,
  },
  {
    to: 8,
    git: `
${impactPageUpgrade}`,
    local: `
${measureTaskUpgrade}`,
  },
];

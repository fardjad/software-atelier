/** How a coding agent upgrades the data of this Playbook. Entries for older versions stay. */
import type { DataUpgrade } from "../../model/index.ts";

export const HYPERAGENTIC_DATA_VERSION = 6;

export const HYPERAGENTIC_UPGRADES: readonly DataUpgrade[] = [
  {
    to: 2,
    git: `
- In \`initiatives/<id>/records/plan/\`, rename the field \`capability\` of each step to \`role\`, and change its value: \`general\` to \`assistant\`, \`reason\` to \`architect\`, \`implement-hard\` to \`engineer\`, \`implement\` to \`implementer\`, \`author\` to \`editor\`, \`research\` to \`researcher\`, and \`review\` to \`reviewer\`. Leave other values as they are.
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
- In \`initiatives/<id>/records/decisions/\` and \`initiatives/<id>/records/questions/\`, change the value \`hard\` of \`reversalCost\` in \`data\` to \`one-way\`.
- In \`initiatives/<id>/records/plan/\`, rename the field \`metric\` of each entry of \`measures\` in \`data\` to \`name\`.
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
- The block for the list of sources has a new name. Look at the \`body\` of each page, in \`initiatives/<id>/pages/*.md\` and in \`pagesByPhase\` of \`initiatives/<id>/iterations/*.json\`. If a line there has only \`[[hyperagentic:block:discovery-input]]\` and is not in a block of code, change it to \`[[hyperagentic:block:source-list]]\`.
- In \`extensions/\`, change \`discovery-input\` to \`source-list\` in \`blocks\` of page templates.`,
  },
  {
    to: 6,
    git: `
- In each Hyperagentic initiative, move each \`impact/measures/<id>.json\` to \`records/measures/<id>.json\`. Wrap the entire old object, including its id, as \`data\` in a record with \`id\` equal to the measure id, \`collection\` equal to \`measures\`, and \`updatedAt\` from \`impact/meta.json\` or the initiative's update time if absent.
- Move \`impact/meta.json\`, if present, to \`records/assessment/default.json\`. Use the same envelope with id \`default\`, collection \`assessment\`, and the entire old object as data. Keep its update time both inside and outside data. Verify each record before removing its original. If a destination differs, preserve both and report the conflict.
- In \`iterations/*.json\`, move any top-level \`impactSummary\` to \`artifacts.assessment.summary\`, keeping all other artifacts.`,
    local: `
- In \`.local/signals.json\`, for signals whose \`initiative\` matches the local name of this initiative, look at each \`apply-decision\` task with \`target.kind\` equal to \`decision\`. If it has no \`target.artifactId\`, set it to \`record:decisions:<id>\` using \`target.id\`. This lets tasks and comments on the same record share its lock.`,
  },
];

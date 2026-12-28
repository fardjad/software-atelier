/** How a coding agent upgrades the data of this Playbook. Entries for older versions stay. */
import type { DataUpgrade } from "../../model/index.ts";

export const HYPERAGENTIC_DATA_VERSION = 5;

export const HYPERAGENTIC_UPGRADES: readonly DataUpgrade[] = [
  {
    to: 2,
    git: `
- In \`initiatives/<id>/records/plan/\`, rename the field \`capability\` of each step to \`role\`, and change its value: \`general\` to \`assistant\`, \`reason\` to \`architect\`, \`implement-hard\` to \`engineer\`, \`implement\` to \`implementer\`, \`author\` to \`editor\`, \`research\` to \`researcher\`, and \`review\` to \`reviewer\`. Leave other values as they are.
- In \`initiatives/<id>/roles/\`, rename \`scout.json\` to \`researcher.json\`. If there is an \`architect.json\` but no \`engineer.json\`, copy \`architect.json\` to \`engineer.json\`, because hard code steps were work of the architect before.
- In \`initiatives/<id>/comments/\`, change the value \`scout\` of the fields \`agent\` and \`handledBy\` to \`researcher\`, also in replies.`,
    local: `
- In \`.local/agents/personal.json\`, under the id of the initiative, rename \`scout\` to \`researcher\`. If there is an \`architect\` but no \`engineer\`, add \`engineer\` with the same values.
- In \`.local/signals.json\`, in the signals with the \`initiativeId\` of the initiative, change the value \`scout\` of the field \`agent\` to \`researcher\`. The field can be in an item, in its \`thread\`, and in a task.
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
];

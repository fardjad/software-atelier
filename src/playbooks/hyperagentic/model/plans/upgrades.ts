export const planRoleUpgrade = `- In \`initiatives/<id>/records/plan/\`, rename the field \`capability\` of each step to \`role\`, and change its value: \`general\` to \`assistant\`, \`reason\` to \`architect\`, \`implement-hard\` to \`engineer\`, \`implement\` to \`implementer\`, \`author\` to \`editor\`, \`research\` to \`researcher\`, and \`review\` to \`reviewer\`. Leave other values as they are.`;

export const planMeasureNameUpgrade = `- In \`initiatives/<id>/records/plan/\`, rename the field \`metric\` of each entry of \`measures\` in \`data\` to \`name\`.`;

export const measureRecordUpgrade = `- In each Hyperagentic initiative, move each \`impact/measures/<id>.json\` to \`records/measures/<id>.json\`. Wrap the entire old object, including its id, as \`data\` in a record with \`id\` equal to the measure id, \`collection\` equal to \`measures\`, and \`updatedAt\` from \`impact/meta.json\` or the initiative's update time if absent.`;

export const assessmentRecordUpgrade = `- Move \`impact/meta.json\`, if present, to \`records/assessment/default.json\`. Use the same envelope with id \`default\`, collection \`assessment\`, and the entire old object as data. Keep its update time both inside and outside data. Verify each record before removing its original. If a destination differs, preserve both and report the conflict.`;

export const archivedAssessmentUpgrade = `- In \`iterations/*.json\`, move any top-level \`impactSummary\` to \`artifacts.assessment.summary\`, keeping all other artifacts.`;

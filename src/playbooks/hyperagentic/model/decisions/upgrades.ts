export const decisionReversalUpgrade = `- In \`initiatives/<id>/records/decisions/\` and \`initiatives/<id>/records/questions/\`, change the value \`hard\` of \`reversalCost\` in \`data\` to \`one-way\`.`;

export const decisionLockUpgrade = `- In \`.local/signals.json\`, for signals whose \`initiative\` matches the local name of this initiative, look at each \`apply-decision\` task with \`target.kind\` equal to \`decision\`. If it has no \`target.artifactId\`, set it to \`record:decisions:<id>\` using \`target.id\`. This lets tasks and comments on the same record share its lock.`;

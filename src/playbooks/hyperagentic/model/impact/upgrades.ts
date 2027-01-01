/** The instructions for the data from before impact pages. */
export const impactPageUpgrade = `- The measures of the plan and the assessment are gone. Impact is now a page in the phase \`impact\`, which has the slugs of its problems in \`dependsOn\`, and its measures are records in \`records/measures/\` with \`page\`, \`name\`, \`goal\`, and \`results\`.
- In \`initiatives/<id>/pages/*.md\`, change the \`type\` \`solution-measures\` in the header to \`solution-direction\`. In \`initiatives/<id>/iterations/*.json\`, change the same value of \`pageType\`.`;

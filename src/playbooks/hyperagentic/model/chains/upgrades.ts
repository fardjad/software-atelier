export const sourceBlockUpgrade = `- The block for the list of sources has a new name. Look at the \`body\` of each page, in \`initiatives/<id>/pages/*.md\` and in \`pagesByPhase\` of \`initiatives/<id>/iterations/*.json\`. If a line there has only \`[[hyperagentic:block:discovery-input]]\` and is not in a block of code, change it to \`[[hyperagentic:block:source-list]]\`.`;

export const sourceExtensionUpgrade = `- In \`extensions/\`, change \`discovery-input\` to \`source-list\` in \`blocks\` of page templates.`;

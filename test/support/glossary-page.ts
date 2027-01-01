/** The glossary page of the documentation, made from the glossary of Atelier's own workspace. */

export interface Term {
  readonly area: string;
  readonly term: string;
  readonly definition: string;
  readonly aliases?: readonly string[];
  readonly invariants?: readonly string[];
}

/** The parts of the page. An area that is not here has no place yet, so the test fails. */
const PARTS = [
  {
    title: "Core",
    intro: "These words apply to every Playbook.",
    areas: ["Workspace", "Signals", "Agents", "Extending Atelier"],
  },
  {
    title: "Sign-in",
    intro:
      "These words belong to Core as well. [How signing in works](../explanation/signing-in.md) explains how they fit together.",
    areas: ["Access"],
  },
  {
    title: "Embedded Playbook",
    intro:
      "These words belong to the Playbook that comes with Atelier. Another Playbook can have its own instead.",
    areas: [
      "Playbook",
      "Chains",
      "Decisions",
      "Plans",
      "Impact",
      "Grilling",
      "Tests",
    ],
  },
];

const INTRO = `# Glossary

The words that Atelier uses in the browser, in commands, in code, and in this documentation. "You" is the person who uses Atelier.

This page is made from the glossary in Atelier's own workspace, and a test compares the two. Change a term there first, and then run \`WRITE_GLOSSARY=1 bun test test/docs.test.ts\`.`;

function sectionOf({ term, definition, aliases = [], invariants = [] }: Term) {
  return [
    `#### ${term}`,
    definition,
    ...(aliases.length > 0 ? [`Also called: ${aliases.join(", ")}.`] : []),
    ...(invariants.length > 0
      ? [invariants.map((i) => `- ${i}`).join("\n")]
      : []),
  ].join("\n\n");
}

export function glossaryPage(terms: readonly Term[]): string {
  const known = PARTS.flatMap((p) => p.areas);
  const lost = terms.filter((t) => !known.includes(t.area));
  if (lost.length > 0) {
    throw new Error(`No part of the page has the area "${lost[0]?.area}".`);
  }
  const parts = PARTS.map(({ title, intro, areas }) =>
    [
      `## ${title}`,
      intro,
      ...areas.flatMap((area) => [
        ...(areas.length > 1 ? [`### ${area}`] : []),
        ...terms
          .filter((t) => t.area === area)
          .toSorted((a, b) => a.term.localeCompare(b.term, "en"))
          .map(sectionOf),
      ]),
    ].join("\n\n"),
  );
  return `${[INTRO, ...parts].join("\n\n")}\n`;
}

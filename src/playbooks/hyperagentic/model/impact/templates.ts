import type { PageTemplate } from "../../../../model/index.ts";
import { IMPACT_RULE } from "./rules.ts";

export const IMPACT_TEMPLATE: PageTemplate = {
  id: "impact",
  label: "Impact",
  description: "What should get better for a problem, and what came of it.",
  defaultPhase: "impact",
  defaultSlug: "07-impact",
  defaultOrder: 70,
  defaultTitle: "Impact",
  defaultSummary: "What should get better, and how we see it.",
  guidance: `Say what should get better for the people who have the problem. ${IMPACT_RULE} Choose few measures, and leave out what nobody can find out. A measure can have a \`prompt\` that tells an agent how to find the result, and \`notBefore\` if it only makes sense after some time.`,
  initialBody: `## What should get better

Who notices it, and how?

## How it was before

What is known about the time before the work, with its evidence.`,
  // A page for a problem says that its chain needs one, so nobody gets it without asking.
  autoScaffold: false,
  blocks: [
    "guidance-banner",
    "markdown-sections",
    "measures",
    "phase-questions",
  ],
  actions: [],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
};

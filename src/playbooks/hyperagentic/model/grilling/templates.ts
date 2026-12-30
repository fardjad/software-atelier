import type { PageTemplate } from "../../../../model/index.ts";
import { QUESTION_RULE } from "../decisions/index.ts";

export const TREE_GRILLING_TEMPLATE: PageTemplate = {
  id: "tree-grilling",
  label: "Tree Grilling",
  description:
    "A tree of topics that are still open. You can grill each branch.",
  defaultPhase: "discuss",
  defaultSlug: "03b-tree-grilling",
  defaultOrder: 35,
  defaultTitle: "Tree Grilling",
  defaultSummary: "The topics that are open, and those that are settled.",
  guidance:
    "Start with a flat list of top-level branches tagged with `[frontier]`, `[open]`, `[settled]`, or `[parked]`. Never pre-populate nested sub-branches initially. Grow child branches only as the user selects, grills, or steers a direction, and save the questions for each active branch with `atelier hyperagentic record upsert questions`. Every question needs the problem and an example from before and after, so that the user can decide without asking back. " +
    QUESTION_RULE,
  initialBody: `## Problem & Scope

- [frontier] **Core user workflow**: What is the primary end-to-end flow we must get right first?
  - [open] **Edge cases**: Which failure modes or empty states matter in v1?
  - [parked] **Future extensions**: Nice-to-haves deferred past this initiative.

## Architecture & Tradeoffs

- [frontier] **Data boundaries**: Where does source-of-truth state live and how is it persisted?
  - [open] **Reversal cost**: Which choices are one-way doors vs cheap defaults?
- [open] **Integration contracts**: External APIs, events, or invariants that cannot break.`,
  autoScaffold: true,
  blocks: ["guidance-banner", "grilling-tree"],
  actions: [
    {
      id: "map-design-tree",
      label: "Draw the tree",
      description:
        "An agent builds or updates the tree from the pages of the phase, the decisions, and what is still open.",
      signalAction: "grill",
      prompt:
        "Inspect the current initiative pages and decisions, then update this Tree Grilling page with a structured nested Markdown topic tree tagged `[frontier]`, `[open]`, `[settled]`, and `[parked]`.",
    },
    {
      id: "grill-frontier",
      label: "Grill the frontier",
      description:
        "An agent asks you about each branch that can be decided now.",
      signalAction: "grill",
      prompt:
        "Grill every `[frontier]` branch in this Tree Grilling page: investigate facts in the repo first, save questions with `atelier hyperagentic record upsert questions` for real decisions, show each one on a page that it is about with `[[hyperagentic:question:<id>]]`, and update the tags once they are decided.",
    },
  ],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
};

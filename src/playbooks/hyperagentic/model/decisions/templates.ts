import type { PageTemplate } from "../../../../model/index.ts";
import { DECISION_RULE } from "./rules.ts";

export const DECISION_LOG_TEMPLATE: PageTemplate = {
  id: "decision-log",
  label: "Decision Log",
  description:
    "The decisions of this initiative, with the tradeoffs behind them.",
  defaultPhase: "discuss",
  defaultSlug: "03-decisions-and-tradeoffs",
  defaultOrder: 30,
  defaultTitle: "Tradeoffs & Decisions",
  defaultSummary: "The decisions, and the tradeoffs behind them.",
  guidance:
    "Sort decisions by what it costs to reverse them. Do not spend much time on cheap ones. Show one-way doors, such as schemas, external contracts, and access, to the user and let them decide. Use comparison tables for multi-option tradeoffs and ```mermaid``` dependency graphs for coupled decisions. " +
    DECISION_RULE,
  initialBody: `## Problems Addressed

- Link each decision/tradeoff back to the Discover problem(s) it solves (e.g. [Problem Brief](page:01-problem-brief)).

## Hard-to-Reverse Decisions (One-Way Doors)

- Record schemas, external APIs, security boundaries, and core invariants here and in the list of decisions below.

## Cheap-to-Reverse Defaults

- Choices the agent can propose, record briefly, and revisit later.

## Grilling Notes

- Trigger **Grill Decisions** to expose hidden assumptions and unvisited branches of the design tree.`,
  autoScaffold: true,
  blocks: [
    "guidance-banner",
    "markdown-sections",
    "decisions-ledger",
    "phase-questions",
  ],
  actions: [
    {
      id: "verify-problem-traceability",
      label: "Check links to problems",
      description:
        "An agent checks whether each decision solves a problem from Discover.",
      signalAction: "grill",
      prompt:
        "Check every decision and solution option in Discuss against the Discover Problem Brief(s): ensure that each decision names a concrete problem in `problems`, and each page in `dependsOn`, and challenge any decision that does not address a real problem.",
    },
    {
      id: "grill-decisions",
      label: "Grill the tradeoffs",
      signalAction: "grill",
      prompt:
        "Grill open tradeoffs in this Decision Log; say for each if it is cheap or a one-way door, and ask the user to decide. Record what they decide.",
    },
    {
      id: "reconcile-drifted",
      label: "Reconcile drifted decisions",
      signalAction: "update-page",
      prompt:
        "Check the drifted decisions against what changed. Reconcile those that still fit, and propose a new decision for the others.",
    },
  ],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
};

export const ADR_INDEX_TEMPLATE: PageTemplate = {
  id: "adr-index",
  label: "Decisions & ADRs (Model)",
  description:
    "An overview of the architecture decision records (ADRs), for choices that are hard to reverse.",
  defaultPhase: "model",
  defaultSlug: "05d-decisions-and-adrs",
  defaultOrder: 55,
  defaultTitle: "Decisions & ADRs",
  defaultSummary: "The architecture decisions that are hard to reverse.",
  guidance:
    "Keep this page as the ADR index linking to child `adr-record` pages and the list of decisions. Add an ADR child page only when a choice is hard to reverse and involves real tradeoffs.",
  initialBody: `## Architecture decisions

Link each ADR child page (\`[ADR-001: Title](page:05d-adr-001)\`) below with status and reversal cost.

| ID | Decision | Verdict | Reversal cost |
| --- | --- | --- | --- |
| ADR-001 | — | — | one-way |`,
  autoScaffold: false,
  blocks: ["guidance-banner", "markdown-sections", "decisions-ledger"],
  actions: [
    {
      id: "grill-adrs",
      label: "Grill the ADRs",
      signalAction: "grill",
      prompt:
        "Review architectural decisions and flag missing ADRs for boundaries that are hard to reverse, and consequences that are drifted.",
    },
  ],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
};

export const ADR_RECORD_TEMPLATE: PageTemplate = {
  id: "adr-record",
  label: "Architecture Decision (ADR)",
  description:
    "One architecture decision that is hard to reverse, with its options and consequences.",
  defaultPhase: "model",
  defaultSlug: "05d-adr-record",
  defaultOrder: 56,
  defaultParentSlug: "05d-decisions-and-adrs",
  defaultTitle: "ADR: Decision Title",
  defaultSummary:
    "The context, the options, the verdict, and the consequences.",
  guidance:
    "Create an ADR page only when a decision is hard to reverse, surprising without context, and a genuine tradeoff between viable options.",
  initialBody: `## Context

What forced this decision.

## Options compared

| Option | Upside | Downside | Reversal cost |
| --- | --- | --- | --- |
| Option A | — | — | one-way |

## Decision and consequences

- Chosen option, why, and what downstream choices depend on it.`,
  autoScaffold: false,
  blocks: ["guidance-banner", "markdown-sections"],
  actions: [],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
};

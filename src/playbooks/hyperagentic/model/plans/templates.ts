import type { PageTemplate } from "../../../../model/index.ts";
import { REVIEW_ORDER_RULE } from "./plan-review.ts";
import { PLAN_RULE, STEP_SIZE_RULE } from "./rules.ts";

export const EXECUTABLE_PLAN_TEMPLATE: PageTemplate = {
  id: "executable-plan",
  label: "Plan",
  description: "What to build: intent, steps, constraints, and checks.",
  defaultPhase: "plan",
  defaultSlug: "06-executable-plan",
  defaultOrder: 60,
  defaultTitle: "Plan",
  defaultSummary: "What to build: intent, steps, constraints, and checks.",
  guidance:
    "Keep the plan small: only steps that are not done yet, and the constraints and checks that still apply. Add a step for the documentation if the work changes how something behaves. Add a step with the role `hyperagentic.reviewer` after risky or larger code changes. " +
    REVIEW_ORDER_RULE +
    " " +
    STEP_SIZE_RULE +
    " Set steps for later to `on-hold`, so that agents skip them. When all steps are done and checked, submit the build report with `atelier hyperagentic record upsert report`. " +
    PLAN_RULE,
  initialBody: `## Intent & Scope

State the exact outcome and why it matters.

## Explicit Constraints & Non-Goals

- What the implementing agent must preserve or avoid.

## Implementation Slices

1. Slice 1: core domain behavior and invariants
2. Slice 2: primary workflows and component boundaries
3. Slice 3: integrations, wiring, and end-to-end verification
4. Slice 4: update affected project documentation (README, docs/, references, CLI/API docs)

## Documentation Impact

- List the documentation of the project that this change affects, or say why it affects none.

## Deterministic Verification Checks

- Unit / invariant tests:
- Architectural fitness functions:
- Documentation lint/format checks:
- Acceptance checks, and what the measures need:

## Build Report

When the checks ran and the documentation is up to date, submit the build report with \`atelier hyperagentic record upsert report --json '...'\`.`,
  autoScaffold: true,
  blocks: [
    "guidance-banner",
    "markdown-sections",
    "executable-plan-spec",
    "phase-questions",
  ],
  actions: [
    {
      id: "synthesize-plan",
      label: "Write the plan from the pages",
      signalAction: "update-page",
      prompt:
        "Write or update the plan (intent, invariants, constraints, steps, checks, and measures) from the pages and decisions of Discover, Discuss, and Model. Add a step for the documentation if the work changes how something behaves. Add a step with the role `hyperagentic.reviewer` after risky or larger code changes. " +
        REVIEW_ORDER_RULE +
        " " +
        STEP_SIZE_RULE +
        " " +
        PLAN_RULE,
      style: "primary",
    },
  ],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
};

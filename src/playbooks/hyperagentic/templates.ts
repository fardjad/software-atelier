import type { PageTemplate } from "../../model/index.ts";
import {
  DECISION_RULE,
  DISCUSSION_RULE,
  MODEL_RULE,
  PLAN_RULE,
  QUESTION_RULE,
} from "./chain-rules.ts";
import { REVIEW_ORDER_RULE } from "./plan-review.ts";
import { STEP_SIZE_RULE } from "./plan-rules.ts";

/**
 * The page templates of the four phases. Agents read the guidance and the prompts.
 */
export const HYPERAGENTIC_PAGE_TEMPLATES: readonly PageTemplate[] = [
  {
    id: "problem-brief",
    label: "Problem Brief",
    description:
      "What is wrong today, who it affects, and what you can observe. No solutions.",
    defaultPhase: "discover",
    defaultSlug: "01-problem-brief",
    defaultOrder: 10,
    defaultTitle: "Problem Brief & Current Reality",
    defaultSummary: "What is wrong today, and who it affects.",
    guidance:
      "Strictly problem-only: describe the pain, who is affected, current failure modes, and observable baseline facts. Prefer an inline ```mermaid``` current-state failure flow or table over long prose. Do NOT put tech stack, architecture, packaging, design decisions, or v1 scoping/non-goals here. Use Split Out Solutions to move solution choices to Discuss linked back to this problem. Save questions for the user with `atelier hyperagentic record upsert questions`, and show each one on this page with `[[hyperagentic:question:<id>]]`. Do not write them into the text.",
    initialBody: `## Problem Statement

Describe the concrete pain, failure mode, or opportunity, without prescribing a fix or architecture.

## Who Is Affected & Current Failure Modes

- Who experiences this problem today, and what breaks or slows down as a result?

## Current Reality & Evidence

- Observable baseline behavior, key repo files, incidents, or user evidence (only facts, no proposed decisions).`,
    autoScaffold: true,
    blocks: [
      "guidance-banner",
      "markdown-sections",
      "source-list",
      "phase-questions",
    ],
    actions: [
      {
        id: "ground-in-repo",
        label: "Find evidence",
        description:
          "An agent looks for evidence in the files of the project and adds it.",
        signalAction: "fetch-source",
        prompt:
          "Inspect the repository to ground this Problem Brief's Current Reality & Evidence section with verified `path:line` citations and concrete baseline facts (no solution choices).",
      },
      {
        id: "separate-problem-from-solutions",
        label: "Move solutions out",
        description:
          "An agent moves solutions and decisions from this page to the phase Discuss, and links them to this problem.",
        signalAction: "update-page",
        prompt:
          "Separate problem framing from solution choices on this page: keep strictly problem statements, affected roles, failure modes, and observable baseline evidence in Discover (`problem-brief`), and move any solution bets, design constraints, stack choices, scope/non-goals, or decisions into Discuss (`solution-measures` or `decision-log` pages) with the slugs of the problems in `dependsOn` of these pages and in `problems` of the decisions. Run `atelier validate` when done.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "solution-measures",
    label: "Solution Direction & Measures",
    description:
      "The direction of the solution, its constraints, what it leaves out, and how to measure whether it worked.",
    defaultPhase: "discuss",
    defaultSlug: "02-solution-and-measures",
    defaultDependsOn: ["01-problem-brief"],
    defaultOrder: 20,
    defaultTitle: "Solution Direction & Measures",
    defaultSummary:
      "What we want to do about the problem, and how we measure whether it worked.",
    guidance:
      "Solution-side framing lives in Discuss (never mixed into Discover's Problem Brief). Define measures that the plan takes over. " +
      [DISCUSSION_RULE, QUESTION_RULE].join(" "),
    initialBody: `## Problem(s) Solved

- Addresses [Problem Brief](page:01-problem-brief). Say which failures this solution fixes.

## Chosen solution bet

Explain each core pillar one by one (what it is, why it exists, how it helps) with focused \`\`\`mermaid\`\`\` diagrams (split into multiple small diagrams rather than one overloaded chart).

## Solution direction, constraints, and scope

- Key delivery constraints and explicit v1 non-goals.

## Tech stack and implementation architecture

- Keep runtime, language, and tooling choices in this dedicated section rather than mixing them into the problem/pillar framing.

## Quantifiable measures

| Measure | Baseline failure | How the solution fixes it | Target |
| --- | --- | --- | --- |
| Primary outcome | What the user does today and why it fails | Concrete mechanism | What is measured, and its target |

Explain each measure in a short subsection covering baseline behavior, why it hurts, how the solution fixes it, and the exact measure.`,
    autoScaffold: true,
    blocks: ["guidance-banner", "markdown-sections"],
    actions: [
      {
        id: "check-problem-alignment",
        label: "Check links to problems",
        description:
          "An agent checks whether each solution and decision here belongs to a problem in Discover.",
        signalAction: "grill",
        prompt:
          "Verify that every solution bet, scope item, and measure on this page directly addresses a documented problem in Discover, and that the page has the slugs of these problems in `dependsOn`; flag any solution-in-search-of-a-problem.",
      },
      {
        id: "add-measures-to-plan",
        label: "Add measures to the plan",
        signalAction: "update-page",
        prompt:
          "Add the constraints and measures of this page to the plan, so that the work includes what it takes to measure them.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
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
  },
  {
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
  },
  {
    id: "c4-architecture",
    label: "C4 Architecture",
    description:
      "An overview of the architecture with the C4 model. Its pages show the context (C1), the containers (C2), and the components (C3).",
    defaultPhase: "model",
    defaultSlug: "04-c4-architecture",
    defaultOrder: 35,
    defaultTitle: "C4 Architecture",
    defaultSummary:
      "The architecture, from the context to its components. Add only the levels that you need.",
    guidance:
      "Keep this page as the C4 index linking to child `c4-view` pages (C1 System Context, C2 Containers, C3 Components if needed). Use visual diagrams (`[[hyperagentic:diagram:<id>]]` or inline ```mermaid```) instead of prose.",
    initialBody: `## C4 views

Create only the levels that clarify boundaries for this initiative:

- **C1, system context**: actors, external systems, and system boundary.
- **C2, containers**: runtime deployables, data stores, and transport protocols.
- **C3, components** *(optional)*: internal modules inside complex containers.`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections", "diagrams-canvas"],
    actions: [
      {
        id: "draft-c4",
        label: "Draft C1 and C2",
        signalAction: "update-page",
        prompt:
          "Draft or refresh C1 System Context and C2 Container child pages (`c4-view`) with focused Mermaid or interactive SVG diagrams.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "c4-view",
    label: "C4 View (C1 / C2 / C3)",
    description:
      "One level of the C4 model, such as the context or the containers.",
    defaultPhase: "model",
    defaultSlug: "04-c4-c1-context",
    defaultOrder: 36,
    defaultParentSlug: "04-c4-architecture",
    defaultTitle: "C1: System Context",
    defaultSummary:
      "One level of the architecture: its parts, who uses them, and how they talk to each other.",
    guidance:
      "Lead with a clean diagram (`[[hyperagentic:diagram:<id>]]` or inline ```mermaid```). Follow only with boundary responsibilities and protocol constraints not already visible in the diagram.",
    initialBody: `## Diagram

\`\`\`mermaid
flowchart LR
  U[User] --> S[System]
\`\`\`

## Responsibilities and protocols

| Element | Responsibility | Protocol / boundary |
| --- | --- | --- |
| System | Core scope | Local / HTTP |`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections"],
    actions: [],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "domain-model",
    label: "DDD (Domain Model)",
    description:
      "The domain model: its areas, terms, and entities. Each larger entity can have its own page.",
    defaultPhase: "model",
    defaultSlug: "04-domain-model-and-invariants",
    defaultOrder: 40,
    defaultTitle: "DDD: Domain Model & Invariants",
    defaultSummary:
      "Entities, value objects, how they change, and what must always be true.",
    guidance:
      "A review by the user helps most here. Keep this page as the domain index: show the aggregate map (`[[hyperagentic:diagram:<id>]]` or ```mermaid```), compact data shapes in the repository's language or pseudocode, and `[Model Name](page:<slug>)` links to a dedicated `domain-entity` page per core model so each model's schema, invariants, and snippets are easy to review and edit. " +
      MODEL_RULE,
    initialBody: `## Aggregate map

Embed an overview diagram (\`[[hyperagentic:diagram:<id>]]\` or \`\`\`mermaid\`\`\`) showing how core models relate.

## Core models

Link each core model to its own \`domain-entity\` page (e.g. \`[Model Name](page:04a-model-entity)\`) with a compact schema summary in the repo's language or pseudocode.

## Cross-model invariants

1. State each invariant as a falsifiable rule.
2. Flag intricate state machines or ordering rules for deterministic checks.`,
    autoScaffold: true,
    blocks: [
      "guidance-banner",
      "markdown-sections",
      "diagrams-canvas",
      "glossary-table",
      "phase-questions",
    ],
    actions: [
      {
        id: "grill-domain",
        label: "Grill the invariants",
        signalAction: "grill",
        prompt:
          "Stress-test this Domain Model: find missing invariants, ambiguous glossary terms, and illegal state transitions.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "domain-entity",
    label: "Domain Entity / Aggregate",
    description:
      "One entity: what it is for, its fields, what must always be true, and how it changes.",
    defaultPhase: "model",
    defaultSlug: "04a-model-entity",
    defaultOrder: 45,
    defaultParentSlug: "04-domain-model-and-invariants",
    defaultTitle: "Model: Entity Name",
    defaultSummary: "One entity, with its fields, invariants, and changes.",
    guidance:
      "Keep one page per core domain model so reviewers can read and edit its schema, invariants, and code snippets in isolation using the repository's native language (or pseudocode). Link back to the main Domain Model index via `[Domain Model](page:04-domain-model-and-invariants)`.",
    initialBody: `## Purpose

Why this model exists and what boundary it owns.

## Schema

\`\`\`text
EntityName
  id: Identifier
\`\`\`

Use the repository's language and idioms (or pseudocode) for fields, value types, and constraints.

## Invariants

1. State each rule that must always hold for this model.

## State transitions and edge cases

- Allowed transitions and illegal states.

## Snippets

\`\`\`text
// Concrete example instance or usage in the repository's language
\`\`\``,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections"],
    actions: [
      {
        id: "grill-entity",
        label: "Grill the model",
        signalAction: "grill",
        prompt:
          "Stress-test this domain entity's schema, field types, invariants, and illegal state transitions.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "architecture-boundaries",
    label: "Code Layout & Architecture",
    description:
      "How the code is organized, what each part is responsible for, and which part may use which.",
    defaultPhase: "model",
    defaultSlug: "05-use-cases-and-boundaries",
    defaultOrder: 50,
    defaultTitle: "Code Layout & Architecture",
    defaultSummary:
      "The parts of the code, what they are responsible for, and which may use which.",
    guidance:
      "Adapt this page to the repository's chosen architecture style (vertical slices, modular monolith, CUPID, Ports & Adapters, component-based, functional core, or repo-native conventions). Describe each module/component's responsibility, contracts, and allowed dependencies without dumping implementation code. Optionally add specialized templates (`cupid-architecture`, `ports-and-adapters`, `c4-architecture`, or child `layer-responsibility` pages) when helpful. " +
      MODEL_RULE,
    initialBody: `## Architecture style & rationale

State the architecture style that fits this codebase and language ecosystem (e.g. vertical slices, CUPID, modular components, Ports & Adapters, or existing repo conventions).

## Module / component map and dependencies

\`\`\`mermaid
flowchart LR
  ENTRY[Entrypoints / UI / API] --> CORE[Core Modules / Components]
  CORE --> DATA[External Systems & Storage]
\`\`\`

## Responsibility map

| Module / component / folder | Owns | Depends on / must avoid | Detail page |
| --- | --- | --- | --- |
| \`module-a/\` | Core capability or domain slice | Keep coupling narrow and explicit | — |
| \`module-b/\` | Integration, delivery, or shared boundary | Avoid leaking internals upward | — |

## Executable fitness rules

- List the repo-native structural or boundary checks (in the repository's own language and toolchain) that verify these architectural rules automatically.`,
    autoScaffold: true,
    blocks: ["guidance-banner", "markdown-sections", "diagrams-canvas"],
    actions: [
      {
        id: "verify-boundaries",
        label: "Draft tests for the boundaries",
        signalAction: "update-page",
        prompt:
          "Add checks for the boundaries on this page to the plan, using the repository's own language and tooling.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "cupid-architecture",
    label: "CUPID Architecture",
    description:
      "A review of a design with the CUPID properties: composable, Unix philosophy, predictable, idiomatic, and domain-based.",
    defaultPhase: "model",
    defaultSlug: "05-cupid-architecture",
    defaultOrder: 50,
    defaultTitle: "CUPID Architecture",
    defaultSummary: "How well the design fits the five CUPID properties.",
    guidance:
      "Add this optional template when designing or reviewing a system with CUPID properties rather than rigid layering. Ground each property in concrete modules, components, and the idioms of the repository's language and ecosystem.",
    initialBody: `## Composable

- How modules or components combine cleanly with small, consistent surface areas and minimal hidden coupling.

## Unix philosophy

- Where each component does one thing well and communicates through clear, narrow contracts.

## Predictable

- How behavior stays deterministic, observable, and easy to test and debug (error handling, invariants, side effects).

## Idiomatic

- Language, framework, and repository conventions this design follows so contributors feel immediately at home.

## Domain-based

- How folders, packages, components, and names mirror the problem domain rather than technical boilerplate.

## Repo-native checks

- Concrete automated checks (tests, linters, boundary rules) in the repo's toolchain that protect these properties.`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections", "diagrams-canvas"],
    actions: [
      {
        id: "grill-cupid",
        label: "Grill the CUPID properties",
        signalAction: "grill",
        prompt:
          "Evaluate this design against CUPID (Composable, Unix philosophy, Predictable, Idiomatic, Domain-based) in the context of the repository's native language and conventions, and flag where unnecessary ceremony or coupling crept in.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "ports-and-adapters",
    label: "Ports & Adapters (Hexagonal)",
    description:
      "An architecture in layers, where the infrastructure depends on the application, and the application on the model.",
    defaultPhase: "model",
    defaultSlug: "05-ports-and-adapters",
    defaultOrder: 50,
    defaultTitle: "Ports & Adapters (Hexagonal Architecture)",
    defaultSummary:
      "The layers, their ports, and the tests that protect the boundaries.",
    guidance:
      "Optional template for initiatives that explicitly choose Ports & Adapters (Hexagonal) architecture. Adapt directory and module names to the repository's language idioms; keep the core domain free of framework/I/O imports and encode dependency rules as repo-native fitness tests.",
    initialBody: `## Layering and dependency direction

\`\`\`mermaid
flowchart LR
  INFRA[Adapters / Infrastructure] -->|implements ports & calls| APP[Use Cases / Application]
  APP -->|orchestrates| MODEL[Domain Model]
  CFG[Config / Composition Root] -.->|edge wiring| INFRA
\`\`\`

Dependencies point strictly inward: adapters -> application/ports -> domain model, with configuration and wiring isolated at the edge.

## Layer responsibilities

| Layer | Owns | Must never import |
| --- | --- | --- |
| Domain model | Entities, aggregates, value objects, pure invariants | Application, adapters, HTTP/DB/UI frameworks |
| Application / use cases | Orchestration and outbound port contracts | Concrete adapter implementations |
| Adapters / infrastructure | Persistence, web, CLI, and external API implementations | — |

## Outbound ports

- List each outbound port contract (persistence, messaging, clock, external clients) and its swappable adapter(s).

## Repo-native fitness checks

- Domain model never imports application or adapter modules.
- Application layer never imports concrete adapters.
- Critical domain invariants live in one canonical place in the domain model.`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections", "diagrams-canvas"],
    actions: [
      {
        id: "draft-hexagonal-fitness",
        label: "Draft tests for the boundaries",
        signalAction: "update-page",
        prompt:
          "Add checks for these rules about imports to the plan, using the repository's own language and toolchain.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
    id: "layer-responsibility",
    label: "Module / Component / Layer",
    description:
      "One module, component, or layer: its folders, what it is responsible for, and what it offers to others.",
    defaultPhase: "model",
    defaultSlug: "05a-module-overview",
    defaultOrder: 51,
    defaultParentSlug: "05-use-cases-and-boundaries",
    defaultTitle: "Module / Component: Name",
    defaultSummary:
      "What this part is responsible for, and what it offers to others.",
    guidance:
      "Do NOT paste implementation code here. Show only the folder/module/component hierarchy, what each part is responsible for, and the domain models, interfaces, or contracts it owns.",
    initialBody: `## Structure

\`\`\`text
module/
  part-a  responsibility
\`\`\`

## Responsibilities

- What this module/component/layer owns and what it explicitly refuses to own.

## Contracts & models owned

- Public signatures, contracts, or links to \`domain-entity\` pages.`,
    autoScaffold: false,
    blocks: ["guidance-banner", "codebase-explorer", "markdown-sections"],
    actions: [],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
  {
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
  },
  {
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
  },
  {
    id: "executable-plan",
    label: "Plan",
    description: "What to build: intent, steps, constraints, and checks.",
    defaultPhase: "plan",
    defaultSlug: "06-executable-plan",
    defaultOrder: 60,
    defaultTitle: "Plan",
    defaultSummary: "What to build: intent, steps, constraints, and checks.",
    guidance:
      "Keep the plan small: only steps that are not done yet, and the constraints and checks that still apply. Add a step for the documentation if the work changes how something behaves. Add a step with the role `reviewer` after risky or larger code changes. " +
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
          "Write or update the plan (intent, invariants, constraints, steps, checks, and measures) from the pages and decisions of Discover, Discuss, and Model. Add a step for the documentation if the work changes how something behaves. Add a step with the role `reviewer` after risky or larger code changes. " +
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
  },
  {
    id: "note",
    label: "Note",
    description: "A page for notes, experiments, or references.",
    defaultPhase: "discover",
    defaultSlug: "note",
    defaultOrder: 100,
    defaultTitle: "Working Note",
    defaultSummary: "A working note.",
    guidance: "",
    initialBody: `## Overview

Capture context, notes, or spike findings here.`,
    autoScaffold: false,
    blocks: ["markdown-sections"],
    actions: [],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
    },
  },
];

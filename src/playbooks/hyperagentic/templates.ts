import type { DocumentStatus, DocumentTemplate } from "../../model/index.ts";

const STANDARD_STATUSES: readonly DocumentStatus[] = [
  "seed",
  "draft",
  "review",
  "approved",
  "stale",
];

/**
 * Default opinionated Hyperagentic + Domain-Driven template set across the 5 Atelier phases.
 */
export const DEFAULT_DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = [
  {
    id: "problem-brief",
    label: "Problem Brief",
    description:
      "Problem-only brief: concrete pain, affected roles/systems, and current baseline reality — no solution choices.",
    defaultPhase: "discover",
    defaultSlug: "01-problem-brief",
    defaultOrder: 10,
    defaultTitle: "Problem Brief & Current Reality",
    defaultSummary:
      "What problem is worth solving, who is affected, and today's observable baseline reality (strictly no solution or architecture decisions).",
    guidance:
      "Strictly problem-only: describe the pain, who is affected, current failure modes, and observable baseline facts. Prefer an inline ```mermaid``` current-state failure flow or table over long prose. Do NOT put tech stack, architecture, packaging, design decisions, or v1 scoping/non-goals here — move anything decision-shaped to Solution Direction, Hypotheses & Measures.",
    initialBody: `## Problem Statement

Describe the concrete pain, failure mode, or opportunity — without prescribing a fix or architecture.

## Who Is Affected & Current Failure Modes

- Who experiences this problem today, and what breaks or slows down as a result?

## Current Reality & Evidence

- Observable baseline behavior, key repo files, incidents, or user evidence (facts only — no proposed decisions).

## Open Questions

- What facts about the problem or current baseline still need verification?`,
    autoScaffold: true,
    blocks: ["guidance-banner", "markdown-sections", "discovery-input", "phase-questions"],
    actions: [
      {
        id: "ground-in-repo",
        label: "Ground in Repo",
        description: "Inspect relevant repo files and attach verified path:line baseline evidence.",
        signalAction: "fetch-source",
        prompt:
          "Inspect the repository to ground this Problem Brief's Current Reality & Evidence section with verified `path:line` citations and concrete baseline facts (no solution choices).",
      },
      {
        id: "grill-problem",
        label: "Grill Problem & Strip Solutions",
        description: "Challenge the framing and flag any disguised solution choices.",
        signalAction: "grill",
        prompt:
          "Grill this Problem Brief: flag and move out any disguised solution, stack, or scoping decisions; verify current baseline reality with evidence; and challenge unstated assumptions.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "hypotheses-measures",
    label: "Solution Direction & Measures",
    description:
      "Chosen solution direction, design constraints, v1 scope/non-goals, and quantifiable post-ship proof metrics.",
    defaultPhase: "discover",
    defaultSlug: "02-hypotheses-and-measures",
    defaultOrder: 20,
    defaultTitle: "Solution Direction, Hypotheses & Measures",
    defaultSummary:
      "Chosen solution bet, design constraints, v1 non-goals, and quantifiable measures that will prove or disprove success.",
    guidance:
      "All solution-side framing lives here (never in Problem Brief): chosen direction, design constraints, explicit v1 non-goals, and quantifiable measures carried forward into the Executable Plan. Use inline ```mermaid``` or `[[diagram:<id>]]` to visualize core pillars/flows instead of walls of text.",
    initialBody: `## Chosen solution bet

Explain each core pillar one by one (what it is, why it exists, how it helps) with focused \`\`\`mermaid\`\`\` diagrams (split into multiple small diagrams rather than one overloaded chart).

## Solution direction, constraints, and scope

- Key delivery constraints and explicit v1 non-goals.

## Tech stack and implementation architecture

- Keep runtime, language, and tooling choices in this dedicated section rather than mixing them into the problem/pillar framing.

## Quantifiable measures

| Measure | Baseline failure | How the solution fixes it | Proxy / target |
| --- | --- | --- | --- |
| Primary outcome | What the user does today and why it fails | Concrete mechanism | Deterministic metric & target |

Explain each measure in a short subsection covering baseline behavior, why it hurts, how the solution fixes it, and the exact proxy metric.`,
    autoScaffold: true,
    blocks: ["guidance-banner", "markdown-sections"],
    actions: [
      {
        id: "sync-measures-to-plan",
        label: "Carry Measures to Plan",
        signalAction: "update-downstream",
        prompt:
          "Propagate these solution constraints, hypotheses, and quantifiable measures into the Executable Plan so instrumentation is built in.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "decision-log",
    label: "Decision Log",
    description: "Triage one-way doors vs. cheap defaults with dependency staleness.",
    defaultPhase: "discuss",
    defaultSlug: "03-decisions-and-tradeoffs",
    defaultOrder: 30,
    defaultTitle: "Tradeoffs & Living Verdicts",
    defaultSummary:
      "One-way vs. cheap-to-reverse choices, edited in place with dependency staleness.",
    guidance:
      "Triage by reversal cost (hyperagentic): move fast on cheap-to-reverse choices; surface hard-to-reverse one-way doors (schemas, external contracts, auth, core invariants) for deliberate human verdict. Use comparison tables for multi-option tradeoffs and ```mermaid``` dependency graphs for coupled decisions.",
    initialBody: `## Hard-to-Reverse Decisions (One-Way Doors)

- Record schemas, external APIs, security boundaries, and core invariants here and in the Living Decisions ledger below.

## Cheap-to-Reverse Defaults

- Choices the agent can propose, record briefly, and revisit later.

## Grilling Notes

- Trigger **Grill Decisions** to expose hidden assumptions and unvisited branches of the design tree.`,
    autoScaffold: true,
    blocks: ["guidance-banner", "markdown-sections", "decisions-ledger", "phase-questions"],
    actions: [
      {
        id: "grill-decisions",
        label: "Grill Tradeoffs",
        signalAction: "grill",
        prompt:
          "Grill open tradeoffs in this Decision Log; classify each as cheap-to-reverse vs hard one-way door and record verdicts.",
      },
      {
        id: "reconcile-stale",
        label: "Reconcile Stale Decisions",
        signalAction: "update-downstream",
        prompt:
          "Review any stale decisions whose upstream dependencies changed and propose updated verdicts.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "c4-architecture",
    label: "C4 Architecture",
    description:
      "Optional C4 architecture section parent: system context (C1), containers (C2), and components (C3) as needed.",
    defaultPhase: "model",
    defaultSlug: "04-c4-architecture",
    defaultOrder: 35,
    defaultTitle: "C4 Architecture",
    defaultSummary:
      "Zoomable system architecture across Context (C1), Containers (C2), and Components (C3) — create child views only for the levels you need.",
    guidance:
      "Keep this page as the C4 index linking to child `c4-view` pages (C1 System Context, C2 Containers, C3 Components if needed). Use visual diagrams (`[[diagram:<id>]]` or inline ```mermaid```) instead of prose.",
    initialBody: `## C4 views

Create only the levels that clarify boundaries for this initiative:

- **C1 — System Context**: actors, external systems, and system boundary.
- **C2 — Containers**: runtime deployables, data stores, and transport protocols.
- **C3 — Components** *(optional)*: internal modules inside complex containers.`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections", "diagrams-canvas"],
    actions: [
      {
        id: "draft-c4",
        label: "Draft C1/C2 Views",
        signalAction: "update-downstream",
        prompt:
          "Draft or refresh C1 System Context and C2 Container child pages (`c4-view`) with focused Mermaid or interactive SVG diagrams.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "c4-view",
    label: "C4 View (C1 / C2 / C3)",
    description:
      "Individual C4 level page (System Context, Container, or Component) nested under C4 Architecture.",
    defaultPhase: "model",
    defaultSlug: "04-c4-c1-context",
    defaultOrder: 36,
    defaultParentSlug: "04-c4-architecture",
    defaultTitle: "C1: System Context",
    defaultSummary: "Focused C4 view showing boundaries, actors/containers, and protocols.",
    guidance:
      "Lead with a clean diagram (`[[diagram:<id>]]` or inline ```mermaid```). Follow only with boundary responsibilities and protocol constraints not already visible in the diagram.",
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
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "domain-model",
    label: "DDD (Domain Model)",
    description:
      "Domain-Driven Design section parent: bounded contexts, ubiquitous language, aggregate map, and links to per-model child pages.",
    defaultPhase: "model",
    defaultSlug: "04-domain-model-and-invariants",
    defaultOrder: 40,
    defaultTitle: "DDD — Domain Model & Invariants",
    defaultSummary:
      "Entities, aggregates, value objects, state transitions, and rules that must always hold.",
    guidance:
      "Human review has highest leverage here. Keep this page as the domain index: show the aggregate map (`[[diagram:<id>]]` or ```mermaid```), compact data shapes in the repository's language or pseudocode, and `[Model Name](page:<slug>)` links to a dedicated `domain-entity` page per core model so each model's schema, invariants, and snippets are easy to review and edit.",
    initialBody: `## Aggregate map

Embed an overview diagram (\`[[diagram:<id>]]\` or \`\`\`mermaid\`\`\`) showing how core models relate.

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
        label: "Challenge Invariants & Edge Cases",
        signalAction: "grill",
        prompt:
          "Stress-test this Domain Model: find missing invariants, ambiguous glossary terms, and illegal state transitions.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "domain-entity",
    label: "Domain Entity / Aggregate",
    description:
      "Dedicated page for a single domain model: purpose, schema in the repo's language or pseudocode, invariants, state transitions, and editable snippets.",
    defaultPhase: "model",
    defaultSlug: "04a-model-entity",
    defaultOrder: 45,
    defaultParentSlug: "04-domain-model-and-invariants",
    defaultTitle: "Model: Entity Name",
    defaultSummary: "Schema, invariants, state transitions, and usage snippets for one core domain model.",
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
        label: "Challenge Model & Invariants",
        signalAction: "grill",
        prompt:
          "Stress-test this domain entity's schema, field types, invariants, and illegal state transitions.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "architecture-boundaries",
    label: "Code Layout & Architecture",
    description:
      "Architecture-agnostic code layout, module/component responsibilities, dependency rules, and repo-native fitness checks (without implementation code).",
    defaultPhase: "model",
    defaultSlug: "05-use-cases-and-boundaries",
    defaultOrder: 50,
    defaultTitle: "Code Layout & Architecture",
    defaultSummary:
      "Codebase structure, module/component responsibilities, dependency rules, and repo-native fitness checks tailored to the chosen architecture style.",
    guidance:
      "Adapt this page to the repository's chosen architecture style (vertical slices, modular monolith, CUPID, Ports & Adapters, component-based, functional core, or repo-native conventions). Describe each module/component's responsibility, contracts, and allowed dependencies without dumping implementation code. Optionally add specialized templates (`cupid-architecture`, `ports-and-adapters`, `c4-architecture`, or child `layer-responsibility` pages) when helpful.",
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
        label: "Draft Fitness Functions",
        signalAction: "update-downstream",
        prompt:
          "Turn the architectural boundaries in this document into concrete repo-native executable fitness checks in the Executable Plan using the repository's own language and tooling.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "cupid-architecture",
    label: "CUPID Architecture",
    description:
      "Optional CUPID architecture template evaluating Composable, Unix philosophy, Predictable, Idiomatic, and Domain-based properties.",
    defaultPhase: "model",
    defaultSlug: "05-cupid-architecture",
    defaultOrder: 50,
    defaultTitle: "CUPID Architecture",
    defaultSummary:
      "Optional CUPID design review covering Composable, Unix philosophy, Predictable, Idiomatic, and Domain-based properties for the chosen language and repo.",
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
        label: "Review CUPID Properties",
        signalAction: "grill",
        prompt:
          "Evaluate this design against CUPID (Composable, Unix philosophy, Predictable, Idiomatic, Domain-based) in the context of the repository's native language and conventions, and flag where unnecessary ceremony or coupling crept in.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "ports-and-adapters",
    label: "Ports & Adapters (Hexagonal)",
    description:
      "Optional hexagonal architecture template defining inward-only layers (infrastructure -> application/ports -> model) and repo-native boundary fitness rules.",
    defaultPhase: "model",
    defaultSlug: "05-ports-and-adapters",
    defaultOrder: 50,
    defaultTitle: "Ports & Adapters (Hexagonal Architecture)",
    defaultSummary:
      "Optional hexagonal layer hierarchy (infrastructure -> application/ports -> model), outbound port contracts, and repo-native boundary fitness checks.",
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
        label: "Draft Boundary Fitness Tests",
        signalAction: "update-downstream",
        prompt:
          "Turn these Ports & Adapters layering rules into concrete repo-native import-boundary fitness checks in the Executable Plan using the repository's own language and toolchain.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "layer-responsibility",
    label: "Module / Component / Layer",
    description:
      "Child page under Code Layout & Architecture describing one module, component, slice, or layer's structure, contracts, and responsibilities (without code).",
    defaultPhase: "model",
    defaultSlug: "05a-module-overview",
    defaultOrder: 51,
    defaultParentSlug: "05-use-cases-and-boundaries",
    defaultTitle: "Module / Component: Name",
    defaultSummary: "Folder/package structure, owned responsibilities, and contracts (no implementation code).",
    guidance:
      "Do NOT paste implementation code here. Show only the folder/module/component hierarchy, what each part is responsible for, and the domain models, interfaces, or contracts it owns.",
    initialBody: `## Structure

\`\`\`text
module/
  part-a  — responsibility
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
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "adr-index",
    label: "Decisions & ADRs (Model)",
    description:
      "Optional section parent under Model & Design collecting Architecture Decision Records (ADRs) for hard-to-reverse design choices.",
    defaultPhase: "model",
    defaultSlug: "05d-decisions-and-adrs",
    defaultOrder: 55,
    defaultTitle: "Decisions & ADRs",
    defaultSummary:
      "Index of architectural decision records (ADRs) capturing hard-to-reverse design choices, tradeoffs, and consequences.",
    guidance:
      "Keep this page as the ADR index linking to child `adr-record` pages and the Living Decisions ledger. Add an ADR child page only when a choice is hard to reverse and involves real tradeoffs.",
    initialBody: `## Architecture decisions

Link each ADR child page (\`[ADR-001: Title](page:05d-adr-001)\`) below with status and reversal cost.

| ID | Decision | Verdict | Reversal cost |
| --- | --- | --- | --- |
| ADR-001 | — | — | Hard |`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections", "decisions-ledger"],
    actions: [
      {
        id: "grill-adrs",
        label: "Challenge ADRs",
        signalAction: "grill",
        prompt:
          "Review architectural decisions and flag missing ADRs for hard-to-reverse boundaries or stale downstream consequences.",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "adr-record",
    label: "Architecture Decision (ADR)",
    description:
      "Optional ADR / Design Decision page under Model & Design for a hard-to-reverse architectural choice.",
    defaultPhase: "model",
    defaultSlug: "05d-adr-record",
    defaultOrder: 56,
    defaultParentSlug: "05d-decisions-and-adrs",
    defaultTitle: "ADR: Decision Title",
    defaultSummary: "Context, options compared, chosen verdict, and consequences for an architectural decision.",
    guidance:
      "Create an ADR page only when a decision is hard to reverse, surprising without context, and a genuine tradeoff between viable options.",
    initialBody: `## Context

What forced this decision.

## Options compared

| Option | Upside | Downside | Reversal cost |
| --- | --- | --- | --- |
| Option A | — | — | Hard |

## Decision and consequences

- Chosen option, why, and what downstream choices depend on it.`,
    autoScaffold: false,
    blocks: ["guidance-banner", "markdown-sections"],
    actions: [],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "executable-plan",
    label: "Executable Plan",
    description: "Self-contained build spec: intent, constraints, invariants, and deterministic checks.",
    defaultPhase: "plan",
    defaultSlug: "06-executable-plan",
    defaultOrder: 60,
    defaultTitle: "Executable Plan (Constraints & Checks)",
    defaultSummary:
      "Self-contained build specification: intent, invariants, constraints, and deterministic checks.",
    guidance:
      "Keep the active Executable Plan minimal: list ONLY unexecuted (upcoming or on-hold) slices, plus ongoing invariants and verification checks. Mark deferred items `on-hold` so the agent skips them. Once work is executed and verified, archive completed steps (`atelier submit-report` with `status: passed` or `atelier archive-done-steps`) and prune completed narrative from this page.",
    initialBody: `## Intent & Scope

State the exact outcome and why it matters.

## Explicit Constraints & Non-Goals

- What the implementing agent must preserve or avoid.

## Implementation Slices

1. Slice 1 — core domain behavior & invariants
2. Slice 2 — primary workflows & component boundaries
3. Slice 3 — integrations, wiring & end-to-end verification

## Deterministic Verification Checks

- Unit / invariant tests:
- Architectural fitness functions:
- Acceptance & hypothesis instrumentation checks:

## Mandatory Post-Build Report

After all verification checks pass, submit the build report via \`atelier submit-report\`.`,
    autoScaffold: true,
    blocks: ["guidance-banner", "markdown-sections", "executable-plan-spec", "phase-questions"],
    actions: [
      {
        id: "synthesize-plan",
        label: "Synthesize Plan from Upstream Docs",
        signalAction: "update-downstream",
        prompt:
          "Synthesize and update the structured Executable Plan (intent, invariants, steps, deterministic checks, hypothesis measures) from all upstream Discover, Discuss, and Model documents.",
        style: "primary",
      },
    ],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
  {
    id: "note",
    label: "Freeform Note",
    description: "General collaborative Markdown document for working notes, spikes, or references.",
    defaultPhase: "discover",
    defaultSlug: "note",
    defaultOrder: 100,
    defaultTitle: "Working Note",
    defaultSummary: "Collaborative working note.",
    guidance: "",
    initialBody: `## Overview

Capture context, notes, or spike findings here.`,
    autoScaffold: false,
    blocks: ["markdown-sections"],
    actions: [],
    capabilities: {
      editableMarkdown: true,
      sectionComments: true,
      statusTransitions: STANDARD_STATUSES,
    },
    source: "builtin",
  },
];

export const HYPERAGENTIC_DOCUMENT_TEMPLATES: readonly DocumentTemplate[] = DEFAULT_DOCUMENT_TEMPLATES;

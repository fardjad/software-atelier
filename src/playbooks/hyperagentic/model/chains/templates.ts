import type { PageTemplate } from "../../../../model/index.ts";
import { QUESTION_RULE } from "../decisions/index.ts";
import { DISCUSSION_RULE, MODEL_RULE } from "./rules.ts";

export const SOLUTION_MEASURES_TEMPLATE: PageTemplate = {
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
};

export const PROBLEM_BRIEF_TEMPLATE: PageTemplate = {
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
};

export const C4_ARCHITECTURE_TEMPLATE: PageTemplate = {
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
};

export const C4_VIEW_TEMPLATE: PageTemplate = {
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
};

export const DOMAIN_MODEL_TEMPLATE: PageTemplate = {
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
};

export const DOMAIN_ENTITY_TEMPLATE: PageTemplate = {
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
};

export const ARCHITECTURE_BOUNDARIES_TEMPLATE: PageTemplate = {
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
};

export const CUPID_ARCHITECTURE_TEMPLATE: PageTemplate = {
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
};

export const PORTS_AND_ADAPTERS_TEMPLATE: PageTemplate = {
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
};

export const LAYER_RESPONSIBILITY_TEMPLATE: PageTemplate = {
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
};

export const NOTE_TEMPLATE: PageTemplate = {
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
};

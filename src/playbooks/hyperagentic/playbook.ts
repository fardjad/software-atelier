import type { Playbook } from "../../model/index.ts";
import { DEFAULT_DOCUMENT_TEMPLATES } from "./templates.ts";

export const DEFAULT_PLAYBOOK_ID = "hyperagentic-software";

export const DEFAULT_HYPERAGENTIC_PLAYBOOK: Playbook = {
  id: DEFAULT_PLAYBOOK_ID,
  name: "Hyperagentic Software Playbook",
  description:
    "Opinionated 4-phase engineering playbook combining problem grounding, reversal-cost decision triage, domain modeling, and minimal constraint-first executable plans (with global Atelier Impact tracking).",
  version: "1.0.0",
  requiredPhases: ["discover", "plan"],
  highLeveragePhases: ["discuss", "model", "plan"],
  templateDependencies: [
    {
      fromDocType: "hypotheses-measures",
      dependsOnDocType: "problem-brief",
      reason: "Solution direction & measures build on Problem Brief",
    },
  ],
  planCompiler: {
    strategy:
      "Keep the Executable Plan minimal and strictly focused on unexecuted (actionable or on-hold) work. Frame it around intent, falsifiable domain invariants, explicit constraints, hypothesis measures, deterministic verification checks, and the mandatory post-build report contract. After steps are executed and verified, archive completed steps out of the active plan (automatically on a passed build report or via `atelier archive-done-steps`) so the plan never grows into an endless changelog.",
    outputTemplateId: "executable-plan",
    requiredTemplateIds: [
      "problem-brief",
      "hypotheses-measures",
      "decision-log",
      "domain-model",
      "architecture-boundaries",
    ],
    principles: [
      "Constraints before instructions: give the implementing agent invariants and boundaries rather than micromanaged lines of code.",
      "Checks before inspection: every invariant and boundary needs a deterministic, non-vacuous verification command.",
      "Carry hypothesis measures forward so the built system instruments and proves its outcome.",
      "Require a structured post-build report (`atelier submit-report`) so recurring failures upgrade the machinery.",
    ],
  },
  phases: [
    {
      id: "discover",
      label: "1. Discover",
      shortLabel: "Discover",
      order: 10,
      defaultEnabled: true,
      absorbGuidance:
        "Before deleting this Discover page, preserve any still-relevant baseline facts, user pain points, or success measures in Problem Brief, Solution Direction & Measures, or Discovery Sources; fix any incoming `page:` links; then delete the page via `atelier delete-page` and run `atelier validate`.",
      frontPage: {
        goal: "Ground concrete problems, affected roles, failure modes, and observable baseline reality in evidence — strictly free of solution choices.",
        instructions:
          "Keep Discover strictly problem-only (pain, failure modes, baseline evidence). If solutions or scoping decisions sneak in, click Split Out Solutions to move them into Discuss & Decide linked back to the problem.",
        outcomes: [
          "Problem-only brief(s) backed by real codebase files, incidents, or user evidence",
          "Clear affected roles, current failure modes, and observable baseline constraints",
          "Zero disguised solution, stack, or architecture choices mixed into Discover",
        ],
      },
      completionCriteria: [
        {
          id: "discover-problem-brief",
          label: "Problem Brief drafted or approved (problem-only)",
          description:
            "Move the Problem Brief beyond its seed state with concrete pain and baseline evidence — no solution choices.",
          rule: { kind: "doc-type-progressed", docType: "problem-brief", minCount: 1 },
        },
        {
          id: "discover-sources",
          label: "At least one grounded source or evidence item captured",
          rule: { kind: "has-sources", minCount: 1 },
        },
        {
          id: "discover-questions",
          label: "No open discovery questions remaining",
          rule: { kind: "no-open-questions" },
        },
      ],
    },
    {
      id: "discuss",
      label: "2. Discuss & Decide",
      shortLabel: "Discuss",
      order: 20,
      defaultEnabled: false,
      absorbGuidance:
        "Before deleting this Discuss & Decide page, ensure every settled verdict and rationale is captured in Living Decisions (`atelier upsert-decision`) and any still-open questions are recorded; fix any incoming `page:` links; then delete the page via `atelier delete-page` and run `atelier validate`.",
      frontPage: {
        goal: "Define solution direction, surface hidden assumptions, grill tradeoffs, and settle one-way-door decisions — ensuring every proposed solution and decision traces back to a Discover problem.",
        instructions:
          "Link every solution and decision page back to the Discover problem(s) it solves (via `dependsOn` or `page:<slug>`). Triage by reversal cost: move fast on cheap defaults, slow down on one-way doors.",
        outcomes: [
          "Solution direction, constraints, and quantifiable measures linked to Discover problem(s)",
          "One-way doors (schemas, external contracts, auth, invariants) explicitly decided",
          "Every proposed solution and decision verified to actually solve a real Discover problem",
        ],
      },
      completionCriteria: [
        {
          id: "discuss-hypotheses",
          label: "Solution Direction, constraints & quantifiable measures defined",
          description:
            "Record the chosen solution bet, design constraints/non-goals, and how we will prove or disprove it after shipping.",
          rule: { kind: "doc-type-progressed", docType: "hypotheses-measures", minCount: 1 },
        },
        {
          id: "discuss-log",
          label: "Decision Log document drafted or approved",
          rule: { kind: "doc-type-progressed", docType: "decision-log", minCount: 1 },
        },
        {
          id: "discuss-linked-to-problem",
          label: "Solutions & decisions connected to a Discover problem",
          description:
            "Every progressed Discuss & Decide page explicitly links to a Discover problem via dependsOn or page:<slug>.",
          rule: { kind: "linked-to-problem" },
        },
        {
          id: "discuss-decisions",
          label: "Structured verdicts recorded with zero stale dependencies",
          rule: { kind: "no-stale-decisions", minCount: 1 },
        },
        {
          id: "discuss-questions",
          label: "No open decision questions remaining",
          rule: { kind: "no-open-questions" },
        },
      ],
    },
    {
      id: "model",
      label: "3. Model & Design",
      shortLabel: "Model",
      order: 30,
      defaultEnabled: false,
      absorbGuidance:
        "Before deleting this Model & Design page, fold any durable domain invariants, ubiquitous language terms, or architecture boundaries into the parent/canonical model doc, Living Glossary (`atelier upsert-glossary`), or Diagrams; fix any incoming `page:` links; then delete the page via `atelier delete-page` and run `atelier validate`.",
      frontPage: {
        goal: "Shape the domain model, ubiquitous language, and architectural boundaries. This is where human review has the highest leverage.",
        instructions:
          "Keep the domain model technology-agnostic, state invariants as falsifiable rules, and capture per-area bounded-context terms in the living glossary.",
        outcomes: [
          "Canonical entities, aggregates, value objects, and falsifiable domain invariants",
          "Per-area bounded-context glossary free of implementation jargon",
          "Interactive system/domain diagrams and executable architectural fitness rules",
        ],
      },
      completionCriteria: [
        {
          id: "model-domain-doc",
          label: "Domain Model & Invariants document drafted or approved",
          rule: { kind: "doc-type-progressed", docType: "domain-model", minCount: 1 },
        },
        {
          id: "model-boundaries-doc",
          label: "Use Cases & Boundaries document drafted or approved",
          rule: { kind: "doc-type-progressed", docType: "architecture-boundaries", minCount: 1 },
        },
        {
          id: "model-glossary",
          label: "Ubiquitous language captured (≥ 1 glossary term)",
          rule: { kind: "has-glossary-terms", minCount: 1 },
        },
        {
          id: "model-diagrams",
          label: "At least one system or domain diagram authored",
          rule: { kind: "has-diagrams", minCount: 1 },
        },
      ],
    },
    {
      id: "plan",
      label: "4. Plan",
      shortLabel: "Plan",
      order: 40,
      defaultEnabled: true,
      absorbGuidance:
        "Before deleting this Plan page, confirm any remaining unexecuted work is captured in the active Executable Plan (`plan.json`) and ongoing invariants/checks are preserved; fix any incoming `page:` links; then delete the page via `atelier delete-page` and run `atelier validate`.",
      frontPage: {
        goal: "Compile all settled context into a self-contained, executable build specification framed around intent, constraints, invariants, and deterministic verification checks.",
        instructions:
          "Use Compile Executable Plan to synthesize upstream documents according to this Playbook's plan compiler rules, then review invariants and checks before handoff.",
        outcomes: [
          "Constraints before instructions; deterministic checks before manual inspection",
          "Ordered vertical slices carrying hypothesis instrumentation forward",
          "Mandatory post-build report contract wired for the implementing agent",
        ],
      },
      completionCriteria: [
        {
          id: "plan-doc",
          label: "Executable Plan document drafted or approved",
          rule: { kind: "doc-type-progressed", docType: "executable-plan", minCount: 1 },
        },
        {
          id: "plan-checks",
          label: "Structured plan contains deterministic verification checks",
          rule: { kind: "has-plan-checks", minCount: 1 },
        },
        {
          id: "plan-questions",
          label: "No open planning questions remaining",
          rule: { kind: "no-open-questions" },
        },
      ],
    },
  ],
  templates: DEFAULT_DOCUMENT_TEMPLATES,
  source: "builtin",
};

export const BUILTIN_PLAYBOOKS: readonly Playbook[] = [DEFAULT_HYPERAGENTIC_PLAYBOOK];

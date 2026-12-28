import type { Playbook, PlaybookBundle } from "../../model/index.ts";
import { checkApprovals } from "./approvals.ts";
import { HYPERAGENTIC_COLLECTIONS } from "./collections.ts";
import { decisionTasks } from "./decision-tasks.ts";
import { GRILLING_OPERATIONS, grillingTasks } from "./grilling.ts";
import { PLAYBOOK_ID } from "./id.ts";
import { incorporateDecision } from "./incorporate-decision.ts";
import { planReportTasks, planStepTasks } from "./plan-step-tasks.ts";
import {
  HYPERAGENTIC_ALIGNMENT_POLICY,
  HYPERAGENTIC_ARCHIVE_POLICY,
} from "./policies.ts";
import { QUESTIONS } from "./questions.ts";
import { requestDecisionTask } from "./request-decision-task.ts";
import { HYPERAGENTIC_ROLES } from "./roles.ts";
import { registerHyperagenticServerRoutes } from "./server.ts";
import { HYPERAGENTIC_PAGE_TEMPLATES } from "./templates.ts";
import {
  HYPERAGENTIC_DATA_VERSION,
  HYPERAGENTIC_UPGRADES,
} from "./upgrades.ts";
import { HYPERAGENTIC_VALIDATORS } from "./validators.ts";

export const EMBEDDED_PLAYBOOK_ID = PLAYBOOK_ID;

export const HYPERAGENTIC_PLAYBOOK: Playbook = {
  id: PLAYBOOK_ID,
  earlierIds: ["hyperagentic-software"],
  name: "Hyperagentic Software Playbook",
  description:
    "Opinionated 4-phase engineering playbook combining problem grounding, reversal-cost decision triage, domain modeling, and constraint-first executable plans.",
  version: "2.0.0",
  dataVersion: HYPERAGENTIC_DATA_VERSION,
  upgrades: HYPERAGENTIC_UPGRADES,
  requiredPhases: ["discover", "plan"],
  highLeveragePhases: ["discuss", "model", "plan"],
  templateDependencies: [
    {
      fromPageType: "solution-measures",
      dependsOnPageType: "problem-brief",
      reason: "Solution direction & measures build on Problem Brief",
    },
  ],
  sidebarViews: [
    {
      id: "questions",
      label: "Open Questions",
      collection: "questions",
      order: 10,
    },
    { id: "decisions", label: "Decisions", collection: "decisions", order: 20 },
    { id: "diagrams", label: "Diagrams", collection: "diagrams", order: 30 },
    { id: "glossary", label: "Glossary", collection: "glossary", order: 40 },
    { id: "sources", label: "Sources", collection: "sources", order: 50 },
  ],
  alignment: HYPERAGENTIC_ALIGNMENT_POLICY,
  archive: HYPERAGENTIC_ARCHIVE_POLICY,
  phases: [
    {
      id: "discover",
      label: "1. Discover",
      shortLabel: "Discover",
      description:
        "Problem-only brief, evidence sources, and baseline reality.",
      order: 10,
      defaultEnabled: true,
      cover: {
        goal: "Establish strictly problem-side clarity: what pain exists, who is affected, current failure modes, and observable baseline reality — zero solution choices.",
        instructions:
          "Capture sources and ground the problem brief in real repo facts. Move solution bets and design decisions to Discuss & Decide.",
        outcomes: [
          "Problem brief grounded in observable current reality (no premature solutions)",
          "Supporting evidence and codebase references captured in Sources",
          "All discovery ambiguities resolved via Open Questions",
        ],
      },
      completionCriteria: [
        {
          id: "discover-problem-brief",
          label: "Problem Brief drafted",
          rule: {
            kind: "page-type-progressed",
            pageType: "problem-brief",
            minCount: 1,
          },
        },
        {
          id: "discover-sources",
          label: "At least 1 evidence source captured",
          rule: {
            kind: "collection-min-count",
            collection: "sources",
            minCount: 1,
          },
        },
        {
          id: "discover-questions",
          label: "No open discovery questions remaining",
          rule: {
            kind: "collection-field-zero",
            collection: "questions",
            field: "status",
            value: "open",
            phaseScoped: true,
          },
        },
      ],
    },
    {
      id: "discuss",
      label: "2. Discuss & Decide",
      shortLabel: "Discuss",
      description: "Ambiguities, grilling, tradeoffs, and living verdicts.",
      order: 20,
      defaultEnabled: false,
      cover: {
        goal: "Define solution direction, grill tradeoffs, and settle one-way-door decisions linked back to Discover problem(s).",
        instructions:
          "Link every solution and decision page back to Discover via dependsOn or page:<slug>. Triage by reversal cost.",
        outcomes: [
          "Solution direction, constraints, and quantifiable measures linked to Discover problem(s)",
          "One-way doors explicitly decided with verdict and rationale",
          "Zero open decision questions remaining",
        ],
      },
      completionCriteria: [
        {
          id: "discuss-hypotheses",
          label: "Solution Direction & quantifiable measures defined",
          rule: {
            kind: "page-type-progressed",
            pageType: "solution-measures",
            minCount: 1,
          },
        },
        {
          id: "discuss-log",
          label: "Decision Log document drafted",
          rule: {
            kind: "page-type-progressed",
            pageType: "decision-log",
            minCount: 1,
          },
        },
        {
          id: "discuss-linked-to-problem",
          label: "Solutions & decisions connected to a Discover problem",
          rule: {
            kind: "linked-to-phase",
            sourcePhases: ["discover"],
            sourcePageTypes: ["problem-brief"],
          },
        },
        {
          id: "discuss-decisions",
          label: "Structured verdicts recorded",
          rule: {
            kind: "collection-min-count",
            collection: "decisions",
            minCount: 1,
          },
        },
        {
          id: "discuss-questions",
          label: "No open decision questions remaining",
          rule: {
            kind: "collection-field-zero",
            collection: "questions",
            field: "status",
            value: "open",
            phaseScoped: true,
          },
        },
      ],
    },
    {
      id: "model",
      label: "3. Model & Design",
      shortLabel: "Model",
      description: "Ubiquitous language, invariants, diagrams, boundaries.",
      order: 30,
      defaultEnabled: false,
      cover: {
        goal: "Shape the domain model, ubiquitous language, and architectural boundaries.",
        instructions:
          "State invariants as falsifiable rules, capture bounded-context terms in Glossary, and add interactive diagrams.",
        outcomes: [
          "Canonical entities, contracts, and falsifiable invariants",
          "Clean living glossary and up-to-date interactive diagrams",
          "Executable architectural fitness functions",
        ],
      },
      completionCriteria: [
        {
          id: "model-domain-doc",
          label: "Domain Model & Invariants drafted",
          rule: {
            kind: "page-type-progressed",
            pageType: "domain-model",
            minCount: 1,
          },
        },
        {
          id: "model-boundaries-doc",
          label: "Use Cases & Boundaries drafted",
          rule: {
            kind: "page-type-progressed",
            pageType: "architecture-boundaries",
            minCount: 1,
          },
        },
        {
          id: "model-glossary",
          label: "Ubiquitous language captured (>= 1 glossary term)",
          rule: {
            kind: "collection-min-count",
            collection: "glossary",
            minCount: 1,
          },
        },
        {
          id: "model-diagrams",
          label: "At least 1 architecture/domain diagram created",
          rule: {
            kind: "collection-min-count",
            collection: "diagrams",
            minCount: 1,
            phaseScoped: true,
          },
        },
      ],
    },
    {
      id: "plan",
      label: "4. Plan",
      shortLabel: "Plan",
      description:
        "Executable specification with invariants, constraints, and checks.",
      order: 40,
      defaultEnabled: true,
      cover: {
        goal: "Compile a minimal constraint-first Executable Plan, verify deterministic checks, keep project documentation in sync, and record post-build outcomes.",
        instructions:
          "Keep only unexecuted steps active. Always account for updating affected project documentation (README, docs/, references, API/CLI docs) alongside code changes. Run all checks, record a Build Report, and record measured outcomes in Impact.",
        outcomes: [
          "Executable Plan with invariants, constraints, documentation updates, and deterministic checks",
          "Affected project documentation updated alongside implementation changes",
          "Passed post-build report recorded in records/report/default.json",
          "Measured outcomes recorded so settled pages can be archived",
        ],
      },
      completionCriteria: [
        {
          id: "plan-doc",
          label: "Executable Plan page drafted",
          rule: {
            kind: "page-type-progressed",
            pageType: "executable-plan",
            minCount: 1,
          },
        },
        {
          id: "plan-checks",
          label: "Deterministic verification checks defined (>= 1)",
          rule: {
            kind: "collection-field-present",
            collection: "plan",
            field: "checks",
            minArrayLength: 1,
          },
        },
        {
          id: "plan-report",
          label: "Post-build report submitted with status passed",
          rule: {
            kind: "collection-field-present",
            collection: "report",
            field: "status",
            equals: "passed",
          },
        },
      ],
    },
  ],
  templates: HYPERAGENTIC_PAGE_TEMPLATES,
  skillFragment: `## Embedded Playbook: Hyperagentic Software (v2.0.0)

Its command is \`atelier hyperagentic\`, and \`atelier hyperagentic --help\` lists everything in it. Its collections, which you reach with \`atelier hyperagentic record <list|get|upsert|delete> <collection>\`:
- \`decisions\` — reversal-cost decisions (\`one-way\` or \`cheap\`), whose id comes from the title, with \`verdict\`, \`rationale\`, \`dependsOn\`, \`affectsNoPage\`, \`status\` (\`proposed\` unless you say otherwise), \`approval\`, and \`replacement\` for one that no longer applies
- \`questions\` — structured Open Questions (\`status: "open" | "answered"\`, \`options[]\`)
- \`grillings\` — the last grilling of a page, with its rounds. Only change it with the operations for it
- \`glossary\` — ubiquitous-language terms (\`area\`, \`term\`, \`definition\`)
- \`diagrams\` — interactive \`svg-declarative\` or \`mermaid\` diagrams embedded via \`[[hyperagentic:diagram:<id>]]\`
- \`sources\` — discovery evidence notes, links, and attachments
- \`plan\` (one record, so leave out its id) — executable steps (including affected project documentation updates), verification checks, and hypothesis measures
- \`report\` (one record, so leave out its id) — post-build verification report

Planning rule: every Executable Plan must account for updating affected project documentation (\`README.md\`, \`docs/\`, \`references/\`, CLI/API guides, or \`SKILL.md\`) whenever user-visible, maintainer-visible, CLI, API, or architectural behavior changes. A plan with risky or larger code changes also needs a step with the role \`reviewer\` that depends on the steps it reviews. Nobody reviews the code otherwise. Leave it out for small changes. The plan page then says that there is no review, and the user decides.

Accepting a decision: only the user can do that. They click Accept in the browser, or you save the decision with \`"status": "accepted"\` and link to what they said:
- \`"approval": {"kind": "comment", "id": "<comment-id>"}\` for a comment that asks for exactly this
- \`"approval": {"kind": "question", "id": "<question-id>"}\` for a question they answered
- \`"approval": {"kind": "message"}\` for what they last typed in the console of a built-in agent. Only that agent can use it
- \`"approval": {"kind": "quote", "quote": "<their words>"}\` for a message in the chat. Atelier cannot check a quote and shows it to the user, so copy it literally
Changing the verdict of an accepted decision needs a new approval. Never treat silence or your own recommendation as one.

Replacing a decision: before you record a decision, search the accepted ones for the same topic. If the new one contradicts or replaces an old one, tell the user which, and ask. Then save the old one with \`"status": "replaced"\` and \`"replacement": {"by": ["<decision-id>"], "approval": {...}}\`, or with a \`reason\` if nothing replaces it, for example because its work is finished. The approval is what the user said about replacing it. Keep the verdict as it was. Never follow a replaced decision. Pages and decisions that depend on it have to be checked, and \`atelier validate\` lists them.

After a decision is accepted or changed, run \`atelier hyperagentic incorporate-decision\`, or \`request-decision-task\` if another agent should edit the pages. If it changes again during an \`apply-decision\` task, that task is withdrawn and a new one is sent. A built-in agent that records a decision always requests the task. \`atelier artifact get record:decisions:<id>\` returns the decision, its \`revision\`, and the pages that depend on it in \`directDownstreams\`. Every accepted decision needs a page that links to it, or \`"affectsNoPage": true\` with the reason in its rationale.

Grilling a page: if the user asks for it, run \`atelier hyperagentic start-grilling\`. Each round is a task with the action \`grill\` and the source \`grilling\`. Do what its message says, then run \`save-grilling-round\` and finish the task. Atelier waits for the answers and sends the next round. It ends when an agent that has not seen the page before finds nothing. If you get that check and know the page already, give it to an agent without your context, such as a subagent. A \`grill\` task without this source is a single round.

Executing a plan: every step in an \`execute-plan\` signal has its own task, and finishing the task saves the result in the plan.
- A step can name its \`role\`, the steps it depends on (\`dependsOn\`), and when it is done (\`acceptance\`). Start it only after the steps it depends on are done.
- Read the constraints, checks, and report instruction with \`atelier hyperagentic record get plan\` before you start.
- A step comes with the results of the steps it depends on (\`context\`), if they have any. \`atelier result list\` shows one line for each step, and \`atelier result get <step-id>\` what came of one. Add \`--changes --file <name>\` only if you need to see a change, for example because your step touches the same file.
- When you finish a step, tell the next agent with \`--next\` what it could not see in the changes, in a few sentences. Atelier lists the changed files itself.
- \`checks\` lists what has to be true when a step is done. Run them before you finish it, and report each with its number, such as \`--check 1=passed --check "2=not-run: needs a login"\`. A check that you do not report counts as not run, and a step with a failed check is not done.
- If a review finds that the plan is not met, or a problem that can happen in realistic use or that an attacker could cause, finish the review as failed with its findings as the summary, and name the step they are about with \`--about <step-id>\`. Smaller problems do not fail it. Mention them in the summary.

Only if you got the whole plan, you also see its end:
- If a step fails or waits, continue with the steps that do not depend on it.
- Let a step that depends on a waiting step wait for the same question.
- Skip a step that depends on a failed step, and say so in the reason.
- Submit the report when all steps have a result. Set \`notRun\` for a check that did not run, and never report it as passed.

If built-in agents did some of the steps, Atelier sends a task with the source \`plan-report\` for the report instead.`,
};

export const HYPERAGENTIC_PLAYBOOK_BUNDLE: PlaybookBundle = {
  manifest: HYPERAGENTIC_PLAYBOOK,
  collections: HYPERAGENTIC_COLLECTIONS,
  alignment: HYPERAGENTIC_ALIGNMENT_POLICY,
  archive: HYPERAGENTIC_ARCHIVE_POLICY,
  validators: HYPERAGENTIC_VALIDATORS,
  taskSources: [planStepTasks, planReportTasks, decisionTasks, grillingTasks],
  checkRecordSave: checkApprovals,
  operations: [
    incorporateDecision,
    requestDecisionTask,
    ...GRILLING_OPERATIONS,
  ],
  roles: HYPERAGENTIC_ROLES,
  signalActions: [
    "answer-question",
    "apply-decision",
    "execute-plan",
    "fetch-source",
    "grill",
    "report-plan",
  ],
  questions: QUESTIONS,
  isRecordSettled: ({ collection, data }) => {
    if (collection === "questions") return data.status === "answered";
    if (collection === "decisions") return data.status !== "proposed";
    return true;
  },
  registerServerRoutes: (ctx) =>
    registerHyperagenticServerRoutes(
      ctx as Parameters<typeof registerHyperagenticServerRoutes>[0],
    ),
};

export const EMBEDDED_PLAYBOOKS: readonly Playbook[] = [HYPERAGENTIC_PLAYBOOK];
export const EMBEDDED_PLAYBOOK_BUNDLES: readonly PlaybookBundle[] = [
  HYPERAGENTIC_PLAYBOOK_BUNDLE,
];

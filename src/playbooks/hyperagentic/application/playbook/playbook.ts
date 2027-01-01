import type { Playbook, PlaybookBundle } from "../../../../model/index.ts";
import {
  CHAIN_RULES,
  chainGapTasks,
  planStepBackground,
  updateAfterStep,
  whyPlanIsOver,
} from "../../model/chains/index.ts";
import {
  AWAITED_RECORDS,
  decisionCorrections,
  decisionTasks,
} from "../../model/decisions/index.ts";
import { MEASURE_ACTION, measureTasks } from "../../model/impact/index.ts";
import {
  planReportTasks,
  REVIEW_ORDER_RULE,
  STEP_SIZE_RULE,
} from "../../model/plans/index.ts";
import {
  checkRecord,
  checkRecordDelete,
  HYPERAGENTIC_ALIGNMENT_POLICY,
  HYPERAGENTIC_ARCHIVE_POLICY,
  HYPERAGENTIC_COLLECTIONS,
  HYPERAGENTIC_DATA_VERSION,
  HYPERAGENTIC_PAGE_TEMPLATES,
  HYPERAGENTIC_ROLES,
  HYPERAGENTIC_UPGRADES,
  HYPERAGENTIC_VALIDATORS,
  PLAYBOOK_ID,
} from "../../model/playbook/index.ts";
import {
  TEST_LAYER_RULE,
  testsTasks,
  UPDATE_TESTS_ACTION,
} from "../../model/tests/index.ts";
import {
  archiveChains,
  deleteWithPages,
  listChains,
  unarchiveChains,
} from "../chains/index.ts";
import {
  incorporateDecision,
  requestDecisionTask,
} from "../decisions/index.ts";
import {
  continueGrilling,
  grillingTasks,
  saveGrillingRound,
  startGrilling,
  stopGrilling,
} from "../grilling/index.ts";

import { recordResult, updateImpact } from "../impact/index.ts";
import { planStepTasks } from "../plans/index.ts";
import {
  describeTests,
  importTests,
  requestTestsTask,
  showTests,
} from "../tests/index.ts";

export const EMBEDDED_PLAYBOOK_ID = PLAYBOOK_ID;

export const HYPERAGENTIC_PLAYBOOK: Playbook = {
  id: PLAYBOOK_ID,
  earlierIds: ["hyperagentic-software"],
  name: "Hyperagentic Software",
  description:
    "Five phases for building software: understand the problem, decide, model, plan, and see if it helped. Decisions that are hard to reverse get the most attention.",
  version: "2.0.0",
  dataVersion: HYPERAGENTIC_DATA_VERSION,
  upgrades: HYPERAGENTIC_UPGRADES,
  requiredPhases: ["discover", "plan"],
  templateDependencies: [
    {
      fromPageType: "solution-direction",
      dependsOnPageType: "problem-brief",
      reason: "The solution direction builds on the problem brief",
    },
  ],
  sidebarViews: [
    {
      id: "questions",
      label: "Questions",
      collection: "questions",
      order: 10,
    },
    { id: "decisions", label: "Decisions", collection: "decisions", order: 20 },
    { id: "diagrams", label: "Diagrams", collection: "diagrams", order: 30 },
    { id: "glossary", label: "Glossary", collection: "glossary", order: 40 },
    { id: "sources", label: "Sources", collection: "sources", order: 50 },
    { id: "tests", label: "Tests", collection: "tests", order: 60 },
  ],
  alignment: HYPERAGENTIC_ALIGNMENT_POLICY,
  archive: HYPERAGENTIC_ARCHIVE_POLICY,
  phases: [
    {
      id: "discover",
      label: "1. Discover",
      shortLabel: "Discover",
      description: "What the problem is, and the evidence for it.",
      order: 10,
      defaultEnabled: true,
      cover: {
        goal: "Understand the problem: what is wrong today, who it affects, and how often it happens. Solutions come later.",
        instructions:
          "Collect sources, and base the problem brief on facts from the project. Move solutions and decisions to the phase Discuss.",
        outcomes: [
          "A problem brief that describes what you can observe today, without solutions",
          "Evidence and places in the code, saved as sources",
          "No open questions about the problem",
        ],
      },
      completionCriteria: [
        {
          id: "discover-problem-brief",
          label: "There is a problem brief",
          rule: {
            kind: "page-type-progressed",
            pageType: "problem-brief",
            minCount: 1,
          },
        },
        {
          id: "discover-sources",
          label: "There is at least one source",
          rule: {
            kind: "collection-min-count",
            collection: "sources",
            minCount: 1,
          },
        },
        {
          id: "discover-questions",
          label: "No open questions in this phase",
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
      label: "2. Discuss",
      shortLabel: "Discuss",
      description: "Questions, grilling, tradeoffs, and decisions.",
      order: 20,
      defaultEnabled: false,
      cover: {
        goal: "Choose the direction of the solution, grill the tradeoffs, and make the decisions that are hard to reverse.",
        instructions:
          "Name the problem in Discover in `dependsOn` of each page that discusses it, and in `problems` of each decision. A link in the text is not enough. Start with the one-way doors.",
        outcomes: [
          "The direction of the solution, and its constraints, linked to a problem from Discover",
          "A verdict and the reasons for each one-way door",
          "No open questions about decisions",
        ],
      },
      completionCriteria: [
        {
          id: "discuss-direction",
          label: "There is a page with the direction of the solution",
          rule: {
            kind: "page-type-progressed",
            pageType: "solution-direction",
            minCount: 1,
          },
        },
        {
          id: "discuss-log",
          label: "There is a decision log",
          rule: {
            kind: "page-type-progressed",
            pageType: "decision-log",
            minCount: 1,
          },
        },
        {
          id: "discuss-linked-to-problem",
          label:
            "Solutions and decisions are linked to a problem from Discover",
          rule: {
            kind: "linked-to-phase",
            sourcePhases: ["discover"],
            sourcePageTypes: ["problem-brief"],
          },
        },
        {
          id: "discuss-decisions",
          label: "There is at least one decision",
          rule: {
            kind: "collection-min-count",
            collection: "decisions",
            minCount: 1,
          },
        },
        {
          id: "discuss-questions",
          label: "No open questions in this phase",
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
      label: "3. Model",
      shortLabel: "Model",
      description: "Terms, invariants, diagrams, and boundaries.",
      order: 30,
      defaultEnabled: false,
      cover: {
        goal: "Define the terms, the domain model, and the boundaries of the architecture.",
        instructions:
          "Write each invariant so that a check can show if it is broken. Add terms to the glossary, and draw diagrams.",
        outcomes: [
          "Entities, contracts, and invariants that can be checked",
          "A clear glossary and current diagrams",
          "Tests that fail if somebody breaks the architecture",
        ],
      },
      completionCriteria: [
        {
          id: "model-domain",
          label: "There is a domain model with invariants",
          rule: {
            kind: "page-type-progressed",
            pageType: "domain-model",
            minCount: 1,
          },
        },
        {
          id: "model-boundaries",
          label: "There is a page about the architecture and its boundaries",
          rule: {
            kind: "page-type-progressed",
            pageType: "architecture-boundaries",
            minCount: 1,
          },
        },
        {
          id: "model-glossary",
          label: "There is at least one term in the glossary",
          rule: {
            kind: "collection-min-count",
            collection: "glossary",
            minCount: 1,
          },
        },
        {
          id: "model-diagrams",
          label: "There is at least one diagram",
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
      description: "What to build, and how to check it.",
      order: 40,
      defaultEnabled: true,
      cover: {
        goal: "Write a small plan that says what must hold, run its checks, and keep the documentation of the project up to date.",
        instructions:
          "Keep only steps that are not done yet. If the code changes, include the documentation that it affects, such as the README. Run all checks and submit a build report.",
        outcomes: [
          "A plan with steps, invariants, constraints, and checks",
          "Documentation that matches the code",
          "A build report with all checks passed",
        ],
      },
      completionCriteria: [
        {
          id: "plan-page",
          label: "There is a page for the plan",
          rule: {
            kind: "page-type-progressed",
            pageType: "executable-plan",
            minCount: 1,
          },
        },
        {
          id: "plan-checks",
          label: "The plan has at least one check",
          rule: {
            kind: "collection-field-present",
            collection: "plan",
            field: "checks",
            minArrayLength: 1,
          },
        },
        {
          id: "plan-report",
          label: "There is a build report, and it passed",
          rule: {
            kind: "collection-field-present",
            collection: "report",
            field: "status",
            equals: "passed",
          },
        },
      ],
    },
    {
      id: "impact",
      label: "5. Impact",
      shortLabel: "Impact",
      description: "What should get better, and if it did.",
      order: 50,
      defaultEnabled: false,
      cover: {
        goal: "Say what should get better for each problem before the work starts, and find out afterwards if it did.",
        instructions:
          "Write a page for a problem, or for several, with their slugs in `dependsOn`. Give it few measures, each with a goal. A problem that is too small for this needs no impact page if somebody says so in the list of chains.",
        outcomes: [
          "For each problem, an impact page, or that it needs none",
          "A goal for each measure, from before the work",
          "Results with their evidence, from after the work",
        ],
      },
      completionCriteria: [
        {
          id: "impact-page",
          label: "There is an impact page",
          rule: {
            kind: "page-type-progressed",
            pageType: "impact",
            minCount: 1,
          },
        },
        {
          id: "impact-measures",
          label: "There is at least one measure",
          rule: {
            kind: "collection-min-count",
            collection: "measures",
            minCount: 1,
          },
        },
      ],
    },
  ],
  templates: HYPERAGENTIC_PAGE_TEMPLATES,
  skillFragment: `## Hyperagentic Software, the embedded Playbook

Its phases are Discover, Discuss, Model, Plan, and Impact. Its command is \`atelier hyperagentic\`, and \`atelier hyperagentic --help\` lists everything in it. Its collections, which you reach with \`atelier hyperagentic record <list|get|upsert|delete> <collection>\`:
- \`decisions\`: choices that the work builds on. The id comes from the title. They have \`topic\`, which groups them in the browser (use one that other decisions already have if it fits), \`reversalCost\` (\`one-way\` or \`cheap\`), \`verdict\`, \`rationale\`, \`dependsOn\`, \`problems\` (the slugs of the problems that it is about), \`noWork\` (true if the user decided that these problems need no work), \`affectsNoPage\`, \`status\` (\`proposed\` unless you say otherwise), \`approval\`, and \`replacement\` for one that no longer applies
- \`chains\`: whether a problem needs a model (\`needsModel\`) and an impact page (\`needsImpact\`). There is one record for each problem, with \`problem\` as the slug of its page and the id \`chain-<slug>\`
- \`questions\`: what only the user can answer (\`status\` is \`open\` or \`answered\`), with \`options\`. A page shows the one that belongs to it with \`[[hyperagentic:question:<id>]]\` on a line of its own
- \`grillings\`: the last grilling of a page, with its rounds. Only change it with the operations for it
- \`glossary\`: terms that everybody uses in the same way (\`area\`, \`term\`, \`definition\`)
- \`diagrams\`: interactive \`svg-declarative\` or \`mermaid\` diagrams. A page shows one with \`[[hyperagentic:diagram:<id>]]\` on a line of its own
- \`sources\`: evidence for the work, such as notes, links, and files
- \`plan\` (one record, so leave out its id): its steps, constraints, and checks
- \`report\` (one record, so leave out its id): the build report, which says what came of the plan
- \`measures\`: what the impact pages want to reach. Each has its \`page\`, a \`name\`, a \`goal\`, and its \`results\`, which Atelier only adds to. Add one with \`record-result\`, and leave \`results\` out if you change something else
- \`tests\` (one record): all tests of the project, by layer of the test pyramid. Only change it with \`import-tests\` and \`describe-tests\`, and read it with \`show-tests\`

${TEST_LAYER_RULE}

The chain of a problem: its discussion, a model if it needs one, the steps of the plan, and its impact. Atelier shows it, and \`atelier hyperagentic list-chains\` says what is missing first. These links make it:
${CHAIN_RULES.map((rule) => `- ${rule}`).join("\n")}

Making a plan: if the work changes how something behaves for users or maintainers, the plan also needs a step for the documentation that describes it, such as \`README.md\` and \`docs/\`. A plan with risky or larger code changes also needs a step with the role \`hyperagentic.reviewer\` that depends on the steps it reviews. Nobody reviews the code otherwise. Leave it out for small changes. The plan page then says that there is no review, and the user decides. ${REVIEW_ORDER_RULE} \`atelier validate\` warns about a plan that does it differently.

${STEP_SIZE_RULE}

Accepting a decision: only the user can do that. They click Accept in the browser, or you save the decision with \`"status": "accepted"\` and link to what they said:
- \`"approval": {"kind": "comment", "id": "<comment-id>"}\` for a comment that asks for exactly this
- \`"approval": {"kind": "question", "id": "<question-id>"}\` for a question they answered
- \`"approval": {"kind": "message"}\` for what they last typed in the console of a built-in agent. Only that agent can use it
- \`"approval": {"kind": "quote", "quote": "<their words>"}\` for a message in the chat. Atelier cannot check a quote and shows it to the user, so copy it literally
Changing the verdict of an accepted decision needs a new approval. Adding \`noWork\` to an accepted decision, or a problem to one that has it, needs an approval in \`noWorkApproval\`. Never treat silence or your own recommendation as one.

Replacing a decision: before you record a decision, search the accepted ones for the same topic. If the new one contradicts or replaces an old one, tell the user which, and ask. Then save the old one with \`"status": "replaced"\` and \`"replacement": {"by": ["<decision-id>"], "approval": {...}}\`, or with a \`reason\` if nothing replaces it, for example because its work is finished. The approval is what the user said about replacing it. Keep the verdict as it was. Never follow a replaced decision. Pages and decisions that depend on it have to be checked, and \`atelier validate\` lists them.

Deleting a page: its decisions, questions, measures, and open steps go with it, unless something else uses them. First show the user what \`atelier page delete <slug> --preview\` lists. If an accepted decision is among them, pass what the user said with \`--basis\`. A decision or a question with the status \`removed\` lost its page and no longer applies. Only deleting a page sets this. If the idea was good or the work is done, archive the page instead.

After a decision is accepted or changed, run \`atelier hyperagentic incorporate-decision\` to change the pages that it affects, or \`atelier hyperagentic request-decision-task\` if another agent should do that. A built-in agent that records a decision always sends the task. Saving a decision sends no task, also not if the verdict changes while a task applies it, and that task is withdrawn. There is one exception, for **Accept** in the browser: if the withdrawn work left pages with an earlier version, an agent corrects only these pages. The card of the decision says so. The exception does not cover a decision that you save. So if you neither apply it nor send the task for all pages, run \`atelier hyperagentic request-decision-task --json '{"decision": "<id>", "earlierOnly": true}'\` after each change of a verdict that the user approved. It sends a task only to correct pages that still have an earlier version, and says so if there are none. If you forget it, the card of the decision offers the user to do it. \`atelier artifact get record:decisions:<id>\` prints the decision, its \`revision\`, and after \`used by:\` the pages that depend on it. Every accepted decision needs a page that links to it, or \`"affectsNoPage": true\` with the reason in its rationale.

Grilling a page: if the user asks for it, run \`atelier hyperagentic start-grilling\`. Each round is a task with the action \`grill\` and the origin \`grilling\`. Do what its message says, then run \`atelier hyperagentic save-grilling-round\` and finish the task. Atelier waits for the answers and sends the next round. It ends when an agent that has not seen the page before finds nothing. If you get that check and know the page already, give it to an agent without your context, such as a subagent. A \`grill\` task without this origin is a single round.

Executing a plan: every step in an \`execute-plan\` signal has its own task, and finishing the task saves the result in the plan.
- A step can name its \`role\`, the steps it depends on (\`dependsOn\`), and when it is done (\`acceptance\`). Start it only after the steps it depends on are done.
- If you got several steps at once and have helpers, such as subagents, you may reuse one warm helper across compatible non-review steps while its context is still economical and valid, or give each step to a helper with a context of its own as \`dependsOn\` says. Always run independent \`reviewer\` steps in a separate helper/session with an empty context. Follow the plan's three-level verification policy (scoped tests on implementation steps, broader checks at integration gates, full test suite with timeout >= 600s in the final report).
- Read the constraints, checks, and report instruction with \`atelier hyperagentic record get plan\` before you start.
- A step comes with the results of the steps it depends on (\`context\`), if they have any. \`atelier result list\` shows one line for each step, and \`atelier result get <origin-id>\` what came of one. Add \`--changes --file <name>\` only if you need to see a change, for example because your step touches the same file.
- When you finish a step, tell the next agent with \`--next\` what it could not see in the changes, in a few sentences. Atelier lists the changed files itself.
- \`resultFields.checks\` lists what has to be true when a step is done. Run them before you finish it, and report each with its number, such as \`--check 1=passed --check "2=not-run: needs a login"\`. A check that you do not report counts as not run, and a step with a failed check is not done.
- A review step leaves the checks of the plan to the build report; it runs only what its own step lists and what it needs to check a finding. If a review finds that the plan is not met, or a problem that can happen in realistic use or that an attacker could cause, finish the review as failed with its findings as the summary, and name the step they are about with \`--about <origin-id>\`. Smaller problems do not fail it. Mention them in the summary.

Only if you got the whole plan, you also see its end:
- If a step fails or waits, continue with the steps that do not depend on it.
- Let a step that depends on a waiting step wait for the same questions.
- Skip a step that depends on a failed step, and say so in the reason.
- Submit the report when all steps have a result. Set \`notRun\` for a check that did not run, and never report it as passed.

If built-in agents did some of the steps, Atelier sends a task with the origin \`plan-report\` for the report instead.`,
};

export const hyperagenticBundle: PlaybookBundle = {
  manifest: HYPERAGENTIC_PLAYBOOK,
  collections: HYPERAGENTIC_COLLECTIONS,
  alignment: HYPERAGENTIC_ALIGNMENT_POLICY,
  archive: HYPERAGENTIC_ARCHIVE_POLICY,
  validators: HYPERAGENTIC_VALIDATORS,
  taskOrigins: [
    {
      ...planStepTasks,
      background: planStepBackground,
      afterTask: updateAfterStep,
    },
    planReportTasks,
    decisionTasks,
    decisionCorrections,
    grillingTasks,
    chainGapTasks,
    measureTasks,
    testsTasks,
  ],
  checkRecordSave: checkRecord,
  onArchive: archiveChains,
  onUnarchive: unarchiveChains,
  onDeletePages: deleteWithPages,
  checkRecordDelete,
  operations: [
    incorporateDecision,
    listChains,
    requestDecisionTask,
    startGrilling(whyPlanIsOver),
    saveGrillingRound,
    continueGrilling,
    stopGrilling,
    updateImpact,
    recordResult,
    importTests,
    describeTests,
    showTests,
    requestTestsTask,
  ],
  roles: HYPERAGENTIC_ROLES,
  signalActions: [
    "answer-question",
    "apply-decision",
    "close-gap",
    "execute-plan",
    "fetch-source",
    "grill",
    MEASURE_ACTION,
    "report-plan",
    UPDATE_TESTS_ACTION,
  ],
  awaitedRecords: AWAITED_RECORDS,
};

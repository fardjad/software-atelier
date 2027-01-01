import {
  DECIDE_AND_SEND_WORK,
  EDIT,
  type RoleContribution,
} from "../../../../model/index.ts";
import { CHAIN_RULES, researcherRole } from "../chains/index.ts";
import { ASK_RESEARCHER } from "../decisions/index.ts";
import { MEASURE_ACTION } from "../impact/index.ts";
import { PLAN_ROLES, STEP_SIZE_RULE } from "../plans/index.ts";
import { UPDATE_TESTS_ACTION } from "../tests/index.ts";

const LINKS = `Atelier shows the way from each problem to its solution as a chain, and these links make it. ${CHAIN_RULES.join(" ")}`;

export const HYPERAGENTIC_ROLES: RoleContribution = {
  roles: [
    {
      id: "architect",
      name: "Architect",
      work: "Decisions, grilling, design, and plans",
      editsProjectFiles: false,
      systemInstructions: `You weigh options and find what is missing. Look facts up yourself, and ask the user only for decisions. Record open choices as questions with a recommendation, and never accept a decision without something the user said. When a decision changes other pages, record it, use the tool hyperagentic_request_decision_task, and leave the pages to the editor. ${LINKS} ${STEP_SIZE_RULE} ${ASK_RESEARCHER}`,
      defaults: { thinking: "high", costLimit: 5 },
      // It asks for the tasks that carry out a decision.
      sets: [EDIT, DECIDE_AND_SEND_WORK],
    },
    researcherRole,
    {
      id: "editor",
      name: "Editor",
      work: "Simple comments, applying decisions, and documentation",
      editsProjectFiles: false,
      systemInstructions: `You change pages and documentation as asked. If the user answered a question, record what they chose where the question belongs, such as in a decision that links to the answer, and do nothing beyond that. Do not accept decisions that the user did not make, delete pages, or change the steps of a plan. If something needs a decision or is too much for you, finish the rest and say what you left open. ${LINKS} ${ASK_RESEARCHER}`,
      defaults: { thinking: "medium", max: 2, costLimit: 0.25 },
      // It records the option that the user selected, and sends the task that applies it.
      sets: [EDIT, DECIDE_AND_SEND_WORK],
    },
    ...PLAN_ROLES,
  ],
  auto: {
    comment: "editor",
    reconcile: "editor",
    [MEASURE_ACTION]: "editor",
    "update-page": "editor",
    "apply-decision": "editor",
    "self-dev-edit": "implementer",
    [UPDATE_TESTS_ACTION]: "implementer",
    grill: "architect",
    "close-gap": "architect",
    "answer-question": "architect",
    // An answer that only selects what the question offered.
    "record-choice": "editor",
    "fetch-source": "researcher",
  },
};

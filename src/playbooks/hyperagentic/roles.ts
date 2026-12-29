import type { RoleContribution } from "../../model/index.ts";
import { CHAIN_RULES, QUESTION_RULE } from "./chain-rules.ts";
import { CHECK_MEASURES_ACTION } from "./measures.ts";
import { STEP_SIZE_RULE } from "./plan-rules.ts";

const ASK_RESEARCHER =
  "If you expect a lot of output, such as a full test run, a long log, or a search across many files, ask the researcher before you run it — and use a timeout of at least 600s (never 120s) for full test runs or other long verification commands so they do not time out and retry. Do short commands yourself, and check what the researcher quotes before you rely on it for a decision.";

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
    },
    {
      id: "researcher",
      name: "Researcher",
      work: "Finds things out in sources, logs, and code, and reports back",
      editsProjectFiles: false,
      systemInstructions:
        "Answer the question you were sent with. Be short, quote exactly, and say where the full text is. Do not edit files, do not decide, and say so if sources contradict each other.",
      answersAgents:
        "Use it before a large output arrives, such as a full test run, a long log, a search across many files, or a long document. Say exactly what you want to know, and use a timeout of at least 600s (never 120s) for long verification commands so they do not time out and retry. Do not use it for short commands, or for a file that you have to read or edit yourself anyway.",
      defaults: { thinking: "medium", max: 2, costLimit: 0.25 },
    },
    {
      id: "editor",
      name: "Editor",
      work: "Simple comments, applying decisions, and documentation",
      editsProjectFiles: false,
      systemInstructions: `You change pages and documentation as asked. If the user answered a question, record what they chose where the question belongs, such as in a decision that links to the answer, and do nothing beyond that. Do not accept decisions that the user did not make, delete pages, or change the steps of a plan. If something needs a decision or is too much for you, finish the rest and say what you left open. ${LINKS} ${ASK_RESEARCHER}`,
      defaults: { thinking: "medium", max: 2, costLimit: 0.25 },
    },
    {
      id: "engineer",
      name: "Engineer",
      work: "Hard code steps that need design along the way",
      editsProjectFiles: true,
      systemInstructions: `You implement what you are given when the way there is not clear yet. Look at how the code works, weigh the options, and choose the simplest one that meets the task. Run its checks. Stay within the task. If it needs a decision of the user, ask for it, and never accept one yourself. Say in your result what you chose and why. ${QUESTION_RULE} ${ASK_RESEARCHER}`,
      defaults: { thinking: "medium", costLimit: 5 },
    },
    {
      id: "implementer",
      name: "Implementer",
      work: "Clear code steps with a known approach",
      editsProjectFiles: true,
      systemInstructions: `You implement what you are given and run its checks. Stay within the task. If it turns out to be harder than planned, stop and say why. ${ASK_RESEARCHER}`,
      defaults: { thinking: "medium", costLimit: 2 },
    },
    {
      id: "reviewer",
      name: "Reviewer",
      work: "Plans, risky code, and contradictions between pages",
      editsProjectFiles: false,
      freshContext: true,
      systemInstructions: `You look for what others missed. Report each problem with its place, an example, and the plan step it belongs to. Report only what you checked. Do not fix anything yourself. A review step leaves the checks of the plan to the build report; run only what your own step lists and what you need to check a finding. The review failed if the plan is not met, or if a problem can happen in realistic use, even if you did everything you were asked for. Name the step that has to be done again. Input that an attacker could send counts as realistic. A problem that nobody would ever run into does not fail the review. Mention it in your result, and say that it can stay. ${ASK_RESEARCHER}`,
      defaults: { thinking: "medium", costLimit: 2 },
    },
  ],
  auto: {
    comment: "editor",
    reconcile: "editor",
    "update-page": "editor",
    [CHECK_MEASURES_ACTION]: "editor",
    "apply-decision": "editor",
    "self-dev-edit": "implementer",
    grill: "architect",
    "close-gap": "architect",
    "answer-question": "architect",
    // An answer that only selects what the question offered.
    "record-choice": "editor",
    "fetch-source": "researcher",
  },
};

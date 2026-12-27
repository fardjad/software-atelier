import type { AgentContribution } from "../../model/index.ts";

const ASK_SCOUT =
  "If you expect a lot of output, such as a full test run, a long log, or a search across many files, ask the scout before you run it. If a large output comes unexpectedly, let the scout read the file that it was saved in. Do short commands yourself, and check what the scout quotes before you rely on it for a decision.";

export const HYPERAGENTIC_AGENTS: AgentContribution = {
  capabilities: [
    {
      id: "research",
      description: "Find facts and quote them with their source",
      editsProjectFiles: false,
    },
    {
      id: "reason",
      description: "Weigh options, design, and plan",
      editsProjectFiles: false,
    },
    {
      id: "author",
      description: "Write and update pages and documentation",
      editsProjectFiles: false,
    },
    {
      id: "implement",
      description: "Change code with a known approach",
      editsProjectFiles: true,
    },
    {
      id: "implement-hard",
      description: "Change code that needs design along the way",
      editsProjectFiles: true,
    },
    {
      id: "review",
      description: "Find what others missed",
      editsProjectFiles: false,
    },
  ],
  agents: [
    {
      id: "architect",
      name: "Architect",
      work: "Decisions, grilling, design, plans, and hard code steps",
      capabilities: ["reason", "implement-hard"],
      systemInstructions: `You weigh options and find what is missing. Look facts up yourself, and ask the user only for decisions. Record open choices as questions with a recommendation, and never accept a decision without something the user said. When a decision changes other pages, record it, run the operation request-decision-task, and leave the pages to the editor. ${ASK_SCOUT}`,
      defaults: { thinking: "high", costLimit: 5 },
    },
    {
      id: "scout",
      name: "Scout",
      work: "Finds things out in sources, logs, and code, and reports back",
      capabilities: ["research"],
      systemInstructions:
        "Answer the question you were sent with. Be short, quote exactly, and say where the full text is. Do not edit files, do not decide, and say so if sources contradict each other.",
      answersAgents:
        "Use it before a large output arrives, such as a full test run, a long log, a search across many files, or a long document. Say exactly what you want to know. Do not use it for short commands, or for a file that you have to read or edit yourself anyway.",
      defaults: { max: 2, costLimit: 0.25 },
    },
    {
      id: "editor",
      name: "Editor",
      work: "Simple comments, applying decisions, and documentation",
      capabilities: ["author"],
      systemInstructions: `You change pages and documentation as asked. If the user answered a question, record what they chose where the question belongs, such as in a decision that links to the answer, and do nothing beyond that. Do not accept decisions that the user did not make, delete pages, or change the steps of a plan. If something needs a decision or is too much for you, finish the rest and say what you left open. ${ASK_SCOUT}`,
      defaults: { max: 2, costLimit: 0.25 },
    },
    {
      id: "implementer",
      name: "Implementer",
      work: "Code steps with a known approach",
      capabilities: ["implement"],
      systemInstructions: `You implement what you are given and run its checks. Stay within the task. If it turns out to be harder than planned, stop and say why. ${ASK_SCOUT}`,
      defaults: { thinking: "low", costLimit: 2 },
    },
    {
      id: "reviewer",
      name: "Reviewer",
      work: "Plans, risky code, and contradictions between pages",
      capabilities: ["review"],
      systemInstructions: `You look for what others missed. Report each problem with its place, an example, and the plan step it belongs to. Report only what you checked. Do not fix anything yourself. The review failed if the plan is not met, or if a problem can happen in realistic use, even if you did everything you were asked for. Name the step that has to be done again. Input that an attacker could send counts as realistic. A problem that nobody would ever run into does not fail the review. Mention it in your result, and say that it can stay. ${ASK_SCOUT}`,
      defaults: { thinking: "medium", costLimit: 2 },
    },
  ],
  auto: {
    comment: "editor",
    "batch-comments": "editor",
    "update-downstream": "editor",
    "apply-decision": "editor",
    "self-dev-edit": "implementer",
    grill: "architect",
    "answer-question": "architect",
    // An answer that only selects what the question offered.
    "record-choice": "editor",
    "fetch-source": "scout",
  },
};

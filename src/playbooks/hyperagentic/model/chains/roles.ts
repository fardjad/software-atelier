import type { RoleContribution } from "../../../../model/index.ts";

type Role = NonNullable<RoleContribution["roles"]>[number];

export const researcherRole: Role = {
  id: "researcher",
  name: "Researcher",
  work: "Finds things out in sources, logs, and code, and reports back",
  editsProjectFiles: false,
  systemInstructions:
    "Answer the question you were sent with. Be short, quote exactly, and say where the full text is. Do not edit files, do not decide, and say so if sources contradict each other.",
  answersAgents:
    "Use it before a large output arrives, such as a full test run, a long log, a search across many files, or a long document. Say exactly what you want to know, and use a timeout of at least 600s (never 120s) for long verification commands so they do not time out and retry. Do not use it for short commands, or for a file that you have to read or edit yourself anyway.",
  defaults: { thinking: "medium", max: 2, costLimit: 0.25 },
};

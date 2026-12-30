export const DECISION_RULE =
  "A decision names the slugs of the problems that it is about in `problems`. If the user decided that these problems need no work, it also has `noWork: true`. To take such a problem up again, the user replaces that decision.";

export const QUESTION_RULE =
  "A question about a problem or its solution needs its placeholder, `[[hyperagentic:question:<id>]]` on a line of its own, on one of the pages that it is about. Without it, Atelier cannot tell which problem waits for the answer.";

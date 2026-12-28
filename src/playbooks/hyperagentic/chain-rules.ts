/**
 * The links that make a chain, in the words that agents get. Built-in agents see neither the
 * instructions of the Playbook nor the guidance of page templates, so all of these texts use them.
 */
export const DISCUSSION_RULE =
  "A page that discusses a problem has the slug of the problem in `dependsOn`. A link in the text is not enough. Whoever writes it also says if the problem needs a model, with `needsModel` in the record `chain-<slug of the problem>` of the collection `chains`.";

export const MODEL_RULE =
  "A page in the phase Model has the slug of the discussion that it follows from in `dependsOn`, and not only the problem. If this discussion covers several problems and the model only some of them, it names these problems there as well.";

export const DECISION_RULE =
  "A decision names the slugs of the problems that it is about in `problems`. If the user decided that these problems need no work, it also has `noWork: true`. To take such a problem up again, the user replaces that decision.";

export const QUESTION_RULE =
  "A question about a problem or its solution needs its placeholder, `[[hyperagentic:question:<id>]]` on a line of its own, on one of the pages that it is about. Without it, Atelier cannot tell which problem waits for the answer.";

export const PLAN_RULE =
  "Each step of a plan names the pages that it carries out in `carriesOut`, usually the problems that it solves. Leave the steps of other problems as they are. Give new steps ids that no earlier step had, and give each measure of a new plan a new id, because results that were recorded for an old id would count for it.";

export const CHAIN_RULES: readonly string[] = [
  DISCUSSION_RULE,
  MODEL_RULE,
  DECISION_RULE,
  QUESTION_RULE,
  PLAN_RULE,
];

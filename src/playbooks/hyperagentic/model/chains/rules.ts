import { DECISION_RULE, QUESTION_RULE } from "../decisions/index.ts";
import { IMPACT_RULE } from "../impact/index.ts";
import { PLAN_RULE } from "../plans/index.ts";

/**
 * The links that make a chain, in the words that agents get. Built-in agents see neither the
 * instructions of the Playbook nor the guidance of page templates, so all of these texts use them.
 */
export const DISCUSSION_RULE =
  "A page that discusses a problem has the slug of the problem in `dependsOn`. A link in the text is not enough. Whoever writes it also says if the problem needs a model and an impact page, with `needsModel` and `needsImpact` in the record `chain-<slug of the problem>` of the collection `chains`.";

export const MODEL_RULE =
  "A page in the phase Model has the slug of the discussion that it follows from in `dependsOn`, and not only the problem. If this discussion covers several problems and the model only some of them, it names these problems there as well.";

export const CHAIN_RULES: readonly string[] = [
  DISCUSSION_RULE,
  MODEL_RULE,
  DECISION_RULE,
  QUESTION_RULE,
  PLAN_RULE,
  IMPACT_RULE,
];

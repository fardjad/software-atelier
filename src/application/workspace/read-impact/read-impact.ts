import {
  type EvaluatedImpact,
  evaluateImpact,
  type ImpactEvaluationInput,
} from "../../../model/index.ts";
import type { ImpactActivity } from "./ports/content.ts";

export function readImpact<
  Source extends Pick<ImpactEvaluationInput, "pages" | "drift" | "playbook">,
>(source: Source, activity: ImpactActivity<NoInfer<Source>>): EvaluatedImpact {
  const { pages, drift, playbook } = source;
  return evaluateImpact({
    pages,
    drift,
    ...(playbook ? { playbook } : {}),
    comments: activity.comments(source),
    signals: activity.signals(source),
  });
}

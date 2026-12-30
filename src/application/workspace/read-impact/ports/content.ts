import type { ImpactEvaluationInput } from "../../../../model/index.ts";

/** Reads signal activity from the same source as the rest of the impact inputs. */
export interface ImpactActivity<Source> {
  comments(source: Source): ImpactEvaluationInput["comments"];
  signals(source: Source): ImpactEvaluationInput["signals"];
}

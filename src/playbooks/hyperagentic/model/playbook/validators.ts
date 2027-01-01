import type { PlaybookValidator } from "../../../../model/index.ts";
import {
  validateChainLinks,
  validateDiagramsAndEmbeds,
} from "../chains/index.ts";
import {
  validateDecisionDependencies,
  validateDecisionPageLinks,
  validateReplacedDecisionLinks,
} from "../decisions/index.ts";
import { validateMeasures } from "../impact/index.ts";
import {
  validatePlanPage,
  validatePlanSteps,
  validateReviewOverlap,
} from "../plans/index.ts";

export const HYPERAGENTIC_VALIDATORS: readonly PlaybookValidator[] = [
  validateDiagramsAndEmbeds,
  validateDecisionDependencies,
  validateDecisionPageLinks,
  validateReplacedDecisionLinks,
  validateChainLinks,
  validatePlanPage,
  validatePlanSteps,
  validateReviewOverlap,
  validateMeasures,
];

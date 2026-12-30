import type { PlaybookValidator } from "../../../../model/index.ts";
import {
  artifactsOf,
  validateChainLinks,
  validateDiagramsAndEmbeds,
} from "../chains/index.ts";
import {
  validateDecisionDependencies,
  validateDecisionPageLinks,
  validateReplacedDecisionLinks,
} from "../decisions/index.ts";
import {
  validateArchivedMeasures,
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
  (input) =>
    validateArchivedMeasures(
      input,
      new Set(
        (input.iterations ?? []).flatMap(
          (it) => artifactsOf(it).measures ?? [],
        ),
      ),
    ),
];

import type { PlaybookServerContext } from "../../../../index.ts";
import {
  markPlanAsExecuted,
  resumeAfterAnswer,
} from "../../application/grilling/index.ts";
import { registerChainRoutes } from "./chains/routes.ts";
import { registerDecisionRoutes } from "./decisions/routes.ts";
import { registerGrillingRoutes } from "./grilling/routes.ts";
import { registerPlanRoutes } from "./plans/routes.ts";
import { registerTestRoutes } from "./tests/routes.ts";

/** Core mounts these routes below /api/initiatives/<initiative>/playbooks/hyperagentic/. */
export function registerHyperagenticServerRoutes(
  ctx: PlaybookServerContext,
): void {
  const { atelier } = ctx;
  registerDecisionRoutes(ctx, {
    resumeAfterAnswer: (id) => resumeAfterAnswer(atelier, id),
  });
  registerGrillingRoutes(ctx);
  registerChainRoutes(ctx);
  registerTestRoutes(ctx);
  registerPlanRoutes(ctx, {
    markPlanAsExecuted: () => markPlanAsExecuted(atelier),
  });
}

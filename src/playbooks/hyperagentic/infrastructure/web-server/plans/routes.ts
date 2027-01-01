import { z } from "zod";
import type { PlaybookServerContext } from "../../../../../index.ts";
import {
  archiveDone,
  editorInput,
  executePlan,
  finishStep,
  type PlanDispatchInput,
  pruneArchived,
  recordMeasures,
  retrySteps,
  type StepResultInput,
  sendBackReview,
} from "../../../application/plans/index.ts";
import { archivedPlanWork } from "../../../model/chains/index.ts";
import { respond } from "../shared/respond.ts";

export function registerPlanRoutes(
  {
    router,
    atelier,
    needs,
  }: Pick<PlaybookServerContext, "router" | "atelier" | "needs">,
  grilling: Parameters<typeof executePlan>[1],
): void {
  router.patch("/plan/steps/:stepId", needs("write"), async (c) =>
    respond(
      c,
      await finishStep(
        atelier,
        c.req.param("stepId"),
        await c.req.json<StepResultInput>(),
      ),
    ),
  );

  router.post("/plan/archive-done", needs("write"), async (c) =>
    respond(c, await archiveDone(atelier)),
  );
  router.delete("/plan/archived", needs("write"), async (c) =>
    respond(c, await pruneArchived(atelier, archivedPlanWork)),
  );
  router.post(
    "/plan/execute",
    needs("send-work", { saves: ["plan", "grillings"] }),
    async (c) => {
      const body = await c.req
        .json<PlanDispatchInput>()
        .catch((): PlanDispatchInput => ({}));
      const dispatch = body.stepIds ? retrySteps : executePlan;
      return respond(c, await dispatch(atelier, grilling, body), 201);
    },
  );
  router.post(
    "/plan/steps/:id/send-back",
    needs("send-work", { saves: ["plan", "grillings"] }),
    async (c) => {
      const { agents } = await c.req
        .json<{ agents?: Readonly<Record<string, string>> }>()
        .catch((): { agents?: Readonly<Record<string, string>> } => ({}));
      return respond(
        c,
        await sendBackReview(
          atelier,
          grilling,
          c.req.param("id"),
          agents ?? {},
        ),
        201,
      );
    },
  );
  router.put("/impact", needs("write"), async (c) => {
    const input = editorInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: z.prettifyError(input.error) }, 400);
    return respond(c, await recordMeasures(atelier, input.data));
  });
}

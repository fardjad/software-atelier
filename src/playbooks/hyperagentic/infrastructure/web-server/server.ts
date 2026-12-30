import type { Context } from "hono";
import { z } from "zod";
import type { PlaybookServerContext } from "../../../../index.ts";
import type { OperationResult } from "../../../../model/index.ts";
import {
  type CloseGapInput,
  closeGap,
} from "../../application/chains/index.ts";
import {
  type AcceptanceInput,
  type AnswerInput,
  acceptDecision,
  answerQuestion,
  confirmDecision,
  correctDecision,
} from "../../application/decisions/index.ts";
import {
  markPlanAsExecuted,
  resumeAfterAnswer,
} from "../../application/grilling/index.ts";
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
} from "../../application/plans/index.ts";
import { archivedPlanWork } from "../../model/chains/index.ts";

function respond(c: Context, result: object, success: 200 | 201 = 200) {
  if ("kind" in result && "error" in result) {
    const { kind, ...body } = result;
    return c.json(
      body,
      kind === "not-found" ? 404 : kind === "conflict" ? 409 : 400,
    );
  }
  return c.json(result, success);
}

/**
 * Embedded Hyperagentic Playbook server routes.
 * Core mounts these below `/api/initiatives/<initiative>/playbooks/hyperagentic/`
 * and passes the Atelier interface, never its own app or paths in the workspace.
 */
export function registerHyperagenticServerRoutes(
  ctx: PlaybookServerContext,
): void {
  const { router, atelier } = ctx;
  const grilling = {
    resumeAfterAnswer: (id: string) => resumeAfterAnswer(atelier, id),
    markPlanAsExecuted: () => markPlanAsExecuted(atelier),
  };

  router.post("/questions/:id/answer", async (c) =>
    respond(
      c,
      await answerQuestion(
        atelier,
        grilling,
        c.req.param("id"),
        await c.req.json<AnswerInput>(),
      ),
    ),
  );

  const operation = async (c: Context, work: Promise<OperationResult>) => {
    try {
      const {
        conflicts: [first],
      } = await work;
      return first
        ? c.json({ error: first.reason }, 409)
        : c.json({ ok: true }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  };
  router.post("/grillings", async (c) =>
    operation(c, atelier.runOperation("start-grilling", await c.req.json())),
  );
  router.post("/grillings/:page/stop", (c) =>
    operation(
      c,
      atelier.runOperation("stop-grilling", { page: c.req.param("page") }),
    ),
  );

  router.post("/decisions/:id/accept", async (c) =>
    respond(
      c,
      await acceptDecision(
        atelier,
        c.req.param("id"),
        await c.req.json<AcceptanceInput>(),
      ),
    ),
  );
  router.post("/decisions/:id/correct", async (c) => {
    const { agent } = await c.req.json<{ agent?: string }>();
    return operation(c, correctDecision(atelier, c.req.param("id"), agent));
  });
  router.post("/decisions/:id/confirm", async (c) => {
    const { revision } = await c.req.json<{ revision?: string }>();
    return respond(
      c,
      await confirmDecision(atelier, c.req.param("id"), revision),
    );
  });
  router.patch("/plan/steps/:stepId", async (c) =>
    respond(
      c,
      await finishStep(
        atelier,
        c.req.param("stepId"),
        await c.req.json<StepResultInput>(),
      ),
    ),
  );
  router.post("/chains/:problem/close-gap", async (c) => {
    const result = await closeGap(
      atelier,
      c.req.param("problem"),
      await c.req.json<CloseGapInput>(),
    );
    return respond(c, result, "sent" in result && result.sent ? 201 : 200);
  });
  router.post("/plan/archive-done", async (c) =>
    respond(c, await archiveDone(atelier)),
  );
  router.delete("/plan/archived", async (c) =>
    respond(c, await pruneArchived(atelier, archivedPlanWork)),
  );
  router.post("/plan/execute", async (c) => {
    const body = await c.req
      .json<PlanDispatchInput>()
      .catch((): PlanDispatchInput => ({}));
    const dispatch = body.stepIds ? retrySteps : executePlan;
    return respond(c, await dispatch(atelier, grilling, body), 201);
  });
  router.post("/plan/steps/:id/send-back", async (c) => {
    const { agents } = await c.req
      .json<{ agents?: Readonly<Record<string, string>> }>()
      .catch((): { agents?: Readonly<Record<string, string>> } => ({}));
    return respond(
      c,
      await sendBackReview(atelier, grilling, c.req.param("id"), agents ?? {}),
      201,
    );
  });
  router.put("/impact", async (c) => {
    const input = editorInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: z.prettifyError(input.error) }, 400);
    return respond(c, await recordMeasures(atelier, input.data));
  });
}

import type { PlaybookServerContext } from "../../../../../index.ts";
import {
  type AcceptanceInput,
  type AnswerInput,
  acceptDecision,
  answerQuestion,
  confirmDecision,
  correctDecision,
} from "../../../application/decisions/index.ts";
import { respond, respondToOperation } from "../shared/respond.ts";

export function registerDecisionRoutes(
  { router, atelier }: Pick<PlaybookServerContext, "router" | "atelier">,
  grilling: Parameters<typeof answerQuestion>[1],
): void {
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
    return respondToOperation(
      c,
      correctDecision(atelier, c.req.param("id"), agent),
    );
  });
  router.post("/decisions/:id/confirm", async (c) => {
    const { revision } = await c.req.json<{ revision?: string }>();
    return respond(
      c,
      await confirmDecision(atelier, c.req.param("id"), revision),
    );
  });
}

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
  {
    router,
    atelier,
    needs,
  }: Pick<PlaybookServerContext, "router" | "atelier" | "needs">,
  grilling: Parameters<typeof answerQuestion>[1],
): void {
  router.post(
    "/questions/:id/answer",
    needs("decide", { saves: ["questions", "grillings"] }),
    async (c) =>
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

  router.post(
    "/decisions/:id/accept",
    needs("decide", { saves: ["decisions", "questions"] }),
    async (c) =>
      respond(
        c,
        await acceptDecision(
          atelier,
          c.req.param("id"),
          await c.req.json<AcceptanceInput>(),
        ),
      ),
  );
  router.post("/decisions/:id/correct", needs("send-work"), async (c) => {
    const { agent } = await c.req.json<{ agent?: string }>();
    return respondToOperation(
      c,
      correctDecision(atelier, c.req.param("id"), agent),
    );
  });
  router.post(
    "/decisions/:id/confirm",
    needs("decide", { saves: ["decisions", "questions"] }),
    async (c) => {
      const { revision } = await c.req.json<{ revision?: string }>();
      return respond(
        c,
        await confirmDecision(atelier, c.req.param("id"), revision),
      );
    },
  );
}

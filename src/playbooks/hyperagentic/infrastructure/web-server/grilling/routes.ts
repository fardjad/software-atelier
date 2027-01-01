import type { PlaybookServerContext } from "../../../../../index.ts";
import { respondToOperation } from "../shared/respond.ts";

export function registerGrillingRoutes({
  router,
  atelier,
  needs,
}: Pick<PlaybookServerContext, "router" | "atelier" | "needs">): void {
  router.post(
    "/grillings",
    needs("send-work", { saves: ["grillings", "questions"] }),
    async (c) =>
      respondToOperation(
        c,
        atelier.runOperation("start-grilling", await c.req.json()),
      ),
  );
  router.post("/grillings/:page/stop", needs("write"), (c) =>
    respondToOperation(
      c,
      atelier.runOperation("stop-grilling", { page: c.req.param("page") }),
    ),
  );
}

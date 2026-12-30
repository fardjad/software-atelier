import type { PlaybookServerContext } from "../../../../../index.ts";
import { respondToOperation } from "../shared/respond.ts";

export function registerGrillingRoutes({
  router,
  atelier,
}: Pick<PlaybookServerContext, "router" | "atelier">): void {
  router.post("/grillings", async (c) =>
    respondToOperation(
      c,
      atelier.runOperation("start-grilling", await c.req.json()),
    ),
  );
  router.post("/grillings/:page/stop", (c) =>
    respondToOperation(
      c,
      atelier.runOperation("stop-grilling", { page: c.req.param("page") }),
    ),
  );
}

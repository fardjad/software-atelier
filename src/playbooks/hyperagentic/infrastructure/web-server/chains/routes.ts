import type { PlaybookServerContext } from "../../../../../index.ts";
import {
  type CloseGapInput,
  closeGap,
} from "../../../application/chains/index.ts";
import { respond } from "../shared/respond.ts";

export function registerChainRoutes({
  router,
  atelier,
}: Pick<PlaybookServerContext, "router" | "atelier">): void {
  router.post("/chains/:problem/close-gap", async (c) => {
    const result = await closeGap(
      atelier,
      c.req.param("problem"),
      await c.req.json<CloseGapInput>(),
    );
    return respond(c, result, "sent" in result && result.sent ? 201 : 200);
  });
}

import {
  CHAIN_GAP_ORIGIN,
  chainsOf,
  gapOriginId,
  gapPhase,
  gapTask,
} from "../../../model/chains/index.ts";
import type { CloseGapAtelier } from "./ports/atelier.ts";

export interface CloseGapInput {
  /** The gap that the user saw. */
  gap?: string;
  chosenAgent?: string;
}

export async function closeGap(
  atelier: CloseGapAtelier,
  problem: string,
  { gap, chosenAgent }: CloseGapInput,
) {
  return atelier.runExclusive(async () => {
    const snap = await atelier.getSnapshot();
    const chains = chainsOf(snap);
    const chain = chains.find((x) => x.problem.slug === problem);
    if (!chain)
      return { error: "There is no such problem", kind: "not-found" as const };
    const task = gapTask(chain, chains, snap.pages, chosenAgent);
    if (!task || chain.gap?.kind !== gap) {
      return {
        error: "The chain changed. Look at it again.",
        kind: "conflict" as const,
      };
    }
    const busy = await atelier.listUnfinishedOrigins(CHAIN_GAP_ORIGIN);
    if (busy.includes(gapOriginId(chain))) return { sent: false };
    // The sidebar would not show a page in a phase that is turned off.
    const { enabledPhases } = snap.initiative;
    const phase = gapPhase(chain);
    if (!enabledPhases.includes(phase)) {
      await atelier.updateInitiative({
        enabledPhases: [...enabledPhases, phase],
      });
    }
    await atelier.emitSignal({ signalTarget: "workspace", tasks: [task] });
    return { sent: true };
  });
}

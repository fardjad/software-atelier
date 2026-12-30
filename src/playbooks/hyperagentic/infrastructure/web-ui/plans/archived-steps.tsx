import type { Iteration } from "../../../../../model/index.ts";
import type { ArchivedChain } from "../../../model/chains/index.ts";

export function archivedSteps(
  iteration: Pick<Iteration, "artifacts">,
  chains: readonly Pick<ArchivedChain, "steps">[],
) {
  const inChains = new Set(chains.flatMap((c) => c.steps.map((s) => s.title)));
  const { executedStepTitles: all = [] } = (iteration.artifacts ?? {}) as {
    readonly executedStepTitles?: readonly string[];
  };
  const executedStepTitles = all.filter((title) => !inChains.has(title));
  if (executedStepTitles.length === 0) return null;
  return (
    <div
      data-atelier-component="archive-steps"
      className="at-subtle border p-3 text-xs"
    >
      <div className="at-text-muted font-semibold">
        Finished steps ({executedStepTitles.length})
      </div>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5">
        {executedStepTitles.map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ol>
    </div>
  );
}

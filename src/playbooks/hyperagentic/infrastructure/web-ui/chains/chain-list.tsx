/** The list of all chains: a row for each problem, and what comes next. */
import { Check, CircleDashed, CircleDot, Minus } from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  type ClientSnapshot,
  contributorUrl,
  InitiativeLink,
  mayDo,
  type SidebarViewRenderProps,
  subjectOf,
  upsertRecord,
  WithAgentChoice,
} from "../../../../../client.ts";
import {
  isTaskFinal,
  type Page,
  recordAnchor,
} from "../../../../../model/index.ts";
import { questionPath } from "../../../application/chains/index.ts";
import {
  CHAIN_GAP_ORIGIN,
  CHAIN_PARTS,
  type ChainPart,
  type ChainPartState,
  chainIdOf,
  chainsOf,
  gapOriginId,
  gapTaskLabel,
  gapText,
  PART_LABELS,
  type ProblemChain,
  partText,
  planPageIn,
  stepAnchor,
} from "../../../model/chains/index.ts";
import { EarlierPlanLinks } from "../plans/archived-plan.tsx";
import { PLAYBOOK } from "../shared/contributor.ts";
import { ActionError, useAction } from "../shared/use-action.tsx";

const STATE_ICONS = {
  done: Check,
  unfinished: CircleDot,
  missing: CircleDashed,
  "not-needed": Minus,
} as const satisfies Record<ChainPartState, unknown>;

const STATE_COLORS: Readonly<Record<ChainPartState, string>> = {
  done: "var(--positive-text)",
  unfinished: "var(--warn-text)",
  missing: "var(--warn-text)",
  "not-needed": "var(--text-muted)",
};

/** Each state has its own shape, so that nobody has to tell colors apart. */
export function PartIcon({ state }: { readonly state: ChainPartState }) {
  const Icon = STATE_ICONS[state];
  return (
    <Icon
      aria-hidden
      className="h-3.5 w-3.5 shrink-0"
      style={{ color: STATE_COLORS[state] }}
    />
  );
}

function PartState({
  chain,
  part,
}: {
  readonly chain: ProblemChain;
  readonly part: ChainPart;
}) {
  const state = chain.parts[part];
  return (
    <span
      className="inline-flex items-center gap-1.5"
      style={{ color: STATE_COLORS[state] }}
    >
      <PartIcon state={state} />
      {partText(chain, part)}
    </span>
  );
}

/** Where the first gap can be closed, if that is a place and not work for an agent. */
export function gapPath(
  { gap, goals, problem }: ProblemChain,
  { pages, iterations }: Pick<ClientSnapshot, "pages" | "iterations">,
): string | null {
  const planPage = planPageIn({ pages, iterations });
  switch (gap?.kind) {
    case "not-described":
      return `/pages/${problem.slug}`;
    case "drifted":
      return `/pages/${gap.about}`;
    case "open-question":
      return questionPath(gap.about ?? "", pages);
    case "to-accept":
      return `/views/decisions#${recordAnchor(gap.about ?? "")}`;
    case "step-not-done":
      return planPage
        ? `/pages/${planPage.slug}#${stepAnchor(gap.about ?? "")}`
        : "/phases/plan";
    case "not-measured":
    case "goal-not-met": {
      const goal = goals.find(({ measure }) => measure.id === gap.about);
      return goal
        ? `/pages/${goal.measure.page}#${recordAnchor(goal.measure.id)}`
        : "/phases/impact";
    }
    default:
      return null;
  }
}

const GAP_LINKS = {
  "not-described": "Describe the problem",
  drifted: "Check the drifted page",
  "open-question": "Answer the question",
  "to-accept": "Accept the decision",
  "step-not-done": "Open the plan",
  "not-measured": "Open the impact page",
  "goal-not-met": "Open the impact page",
} as const;

const LINK = "font-semibold underline underline-offset-2";

function PageLinks({ pages }: { readonly pages: readonly Page[] }) {
  return pages.map((p) => (
    <InitiativeLink
      key={p.slug}
      path={`/pages/${p.slug}`}
      className="block underline underline-offset-2"
    >
      {p.title}
    </InitiativeLink>
  ));
}

/** Whether a chain needs a page. Only somebody can say that. */
function NeedChoice({
  id,
  label,
  yes,
  value,
  disabled,
  onChoose,
}: {
  readonly id: string;
  readonly label: string;
  readonly yes: string;
  readonly value: boolean | undefined;
  readonly disabled: boolean;
  readonly onChoose: (answer: boolean) => void;
}) {
  return (
    <select
      id={id}
      aria-label={label}
      disabled={disabled}
      value={value === undefined ? "" : value ? "yes" : "no"}
      onChange={(e) => onChoose(e.target.value === "yes")}
      className="at-input mt-1 w-full max-w-44 px-1 py-1 text-xs"
    >
      {value === undefined && <option value="">Choose</option>}
      <option value="yes">{yes}</option>
      <option value="no">Needs none</option>
    </select>
  );
}

function ChainRow({
  chain,
  snapshot,
  onReload,
  onArchive,
}: {
  readonly chain: ProblemChain;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
  readonly onArchive?: SidebarViewRenderProps["onArchive"] | undefined;
}) {
  const modelId = useId();
  const impactId = useId();
  const { busy, error, run } = useAction(onReload);
  const { problem, discussions, models, impacts, noWork, gap } = chain;
  const { needsModel, needsImpact } = chain;

  const choose = (answer: {
    readonly needsModel?: boolean;
    readonly needsImpact?: boolean;
    readonly noNewSteps?: true;
  }) =>
    run(() => {
      const id = chainIdOf(problem.slug);
      const data = {
        problem: problem.slug,
        needsModel,
        needsImpact,
        noNewSteps: chain.noNewSteps,
        ...answer,
      };
      return upsertRecord(PLAYBOOK, "chains", data, id);
    });
  const send = (choice: { readonly chosenAgent?: string }) =>
    run(async () => {
      const path = `chains/${encodeURIComponent(problem.slug)}/close-gap`;
      const res = await fetch(contributorUrl(PLAYBOOK, path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gap: gap?.kind, ...choice }),
      });
      if (!res.ok) {
        const { error: reason } = (await res.json()) as { error?: string };
        throw new Error(reason ?? "The task could not be sent.");
      }
    });

  const task = snapshot.signals
    .flatMap((s) => s.tasks)
    .find(
      (t) =>
        t.origin?.kind === CHAIN_GAP_ORIGIN &&
        t.origin.id === gapOriginId(chain) &&
        !isTaskFinal(t),
    );
  const label = gapTaskLabel(chain);
  const path = gapPath(chain, snapshot);

  const next = (): ReactNode => {
    if (!gap && onArchive) {
      return (
        <button
          type="button"
          onClick={() => onArchive(problem.slug)}
          className="at-btn-primary px-2.5 py-1 text-xs font-semibold"
        >
          Archive it
        </button>
      );
    }
    if (!gap) {
      return (
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Check aria-hidden className="h-3.5 w-3.5" />
          Finished
        </span>
      );
    }
    if (!mayDo("send-work")) return gapText(chain);
    if (task) {
      return (
        <InitiativeLink
          path={`/agents/tasks/${encodeURIComponent(task.id)}`}
          className={LINK}
        >
          Sent to an agent
        </InitiativeLink>
      );
    }
    if (label) {
      return (
        <WithAgentChoice snapshot={snapshot} auto={{ action: "close-gap" }}>
          {(choice) => (
            <button
              type="button"
              disabled={busy}
              onClick={() => void send(choice)}
              className="at-btn-primary px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
            >
              {label}
            </button>
          )}
        </WithAgentChoice>
      );
    }
    if (gap.kind === "model-unknown" || gap.kind === "impact-unknown") {
      const isModel = gap.kind === "model-unknown";
      return (
        <label
          htmlFor={isModel ? modelId : impactId}
          className="cursor-pointer font-semibold"
        >
          Say if it needs {isModel ? "a model" : "an impact page"}
        </label>
      );
    }
    return path && gap.kind in GAP_LINKS ? (
      <InitiativeLink path={path} className={LINK}>
        {GAP_LINKS[gap.kind as keyof typeof GAP_LINKS]}
      </InitiativeLink>
    ) : (
      gapText(chain)
    );
  };

  const planPage = planPageIn(snapshot);
  const cells: Readonly<Record<Exclude<ChainPart, "problem">, ReactNode>> = {
    discuss: <PageLinks pages={discussions} />,
    model: (
      <>
        <PageLinks pages={models} />
        {!noWork && mayDo("write") && (
          <NeedChoice
            id={modelId}
            label={`Model for ${problem.title}`}
            yes="Needs a model"
            value={needsModel}
            disabled={busy}
            onChoose={(answer) => void choose({ needsModel: answer })}
          />
        )}
      </>
    ),
    plan: (
      <>
        {chain.steps.length > 0 && planPage && <PageLinks pages={[planPage]} />}
        <EarlierPlanLinks earlier={chain.earlier} />
        {gap?.kind === "changed-since-plan" && mayDo("write") && (
          <button
            type="button"
            disabled={busy}
            aria-label={`No new steps for ${problem.title}`}
            title="Say that what changed needs no new steps"
            onClick={() => void choose({ noNewSteps: true })}
            className="at-btn-secondary mt-1 px-2 py-0.5 font-semibold disabled:opacity-40"
          >
            No new steps
          </button>
        )}
        {chain.noNewSteps && chain.parts.plan === "done" && (
          <span className="at-text-muted block">
            {subjectOf(chain.noNewSteps.by)} said that it needs no new steps
          </span>
        )}
      </>
    ),
    // A page answers the question itself.
    impact:
      impacts.length > 0 ? (
        <PageLinks pages={impacts} />
      ) : (
        !noWork && (
          <>
            {mayDo("write") && (
              <NeedChoice
                id={impactId}
                label={`Impact page for ${problem.title}`}
                yes="Needs an impact page"
                value={needsImpact}
                disabled={busy}
                onChoose={(answer) => void choose({ needsImpact: answer })}
              />
            )}
            {needsImpact !== undefined && chain.needsImpactBy && (
              <span className="at-text-muted block">
                {subjectOf(chain.needsImpactBy)} said so
              </span>
            )}
          </>
        )
      ),
  };

  return (
    <tr
      className="at-border-subtle border-b align-top last:border-b-0"
      data-atelier-component="chain-row"
    >
      <th scope="row" className="p-2.5 text-left font-normal">
        <InitiativeLink path={`/pages/${problem.slug}`} className={LINK}>
          {problem.title}
        </InitiativeLink>
        {chain.parts.problem !== "done" && (
          <div className="mt-1">
            <PartState chain={chain} part="problem" />
          </div>
        )}
      </th>
      {(["discuss", "model", "plan", "impact"] as const).map((part) => (
        <td key={part} className="space-y-1 p-2.5">
          <PartState chain={chain} part={part} />
          <div className="at-text-support">{cells[part]}</div>
        </td>
      ))}
      <td className="space-y-1 p-2.5">
        {next()}
        {gap && onArchive && mayDo("decide") && (
          <button
            type="button"
            aria-label={`Archive ${problem.title}`}
            onClick={() => onArchive(problem.slug)}
            className="at-text-support block underline underline-offset-2"
          >
            Archive anyway
          </button>
        )}
        <ActionError error={error} />
      </td>
    </tr>
  );
}

export function ChainList({
  snapshot,
  onReload,
  onArchive,
}: SidebarViewRenderProps) {
  const chains = chainsOf(snapshot);
  const open = chains.filter((c) => c.gap).length;
  return (
    <div
      className="mx-auto max-w-5xl space-y-4 pb-8"
      data-atelier-component="chain-list"
    >
      <header>
        <h2 className="text-base font-bold">Chains ({chains.length})</h2>
        <p className="at-text-support mt-1 text-xs leading-relaxed">
          Each problem has a chain: its discussion, a model if it needs one, the
          steps of the plan, and what should get better. The last column has
          what is missing first.
        </p>
      </header>
      {chains.length === 0 ? (
        <p className="at-subtle at-text-muted border border-dashed px-4 py-3 text-xs">
          There is no problem yet. Add a page of the type Problem Brief to the
          phase Discover, and its chain appears here.
        </p>
      ) : (
        <>
          <p className="at-text-muted text-xs">
            {open === 0
              ? "All chains are finished."
              : `${open} of ${chains.length} ${chains.length === 1 ? "has" : "have"} a gap.`}
          </p>
          <div className="at-surface overflow-x-auto border">
            <table className="w-full min-w-[46rem] text-xs">
              <thead>
                <tr className="at-border-subtle at-text-muted border-b text-left">
                  {[...CHAIN_PARTS.map((p) => PART_LABELS[p]), "Next"].map(
                    (name) => (
                      <th
                        key={name}
                        scope="col"
                        className="p-2.5 font-semibold"
                      >
                        {name}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {chains.map((chain) => (
                  <ChainRow
                    key={chain.problem.slug}
                    chain={chain}
                    snapshot={snapshot}
                    onReload={onReload}
                    onArchive={onArchive}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

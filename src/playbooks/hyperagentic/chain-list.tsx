/** The list of all chains: a row for each problem, and what comes next. */
import { Check, CircleDashed, CircleDot, Minus } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  type ClientSnapshot,
  contributorUrl,
  InitiativeLink,
  isStaticReadOnlyMode,
  recordAnchor,
  type SidebarViewRenderProps,
  upsertRecord,
  WithAgentChoice,
} from "../../client.ts";
import { isTaskFinal, type Page } from "../../model/index.ts";
import { CHAIN_GAP_ORIGIN, gapOriginId, gapTaskLabel } from "./chain-tasks.ts";
import { gapText, PART_LABELS, partText } from "./chain-texts.ts";
import {
  CHAIN_PARTS,
  type ChainPart,
  type ChainPartState,
  chainsOf,
  type ProblemChain,
  stepAnchor,
} from "./chains.ts";
import { PLAYBOOK_ID } from "./id.ts";
import { chainIdOf } from "./schemas.ts";
import { questionPath } from "./start-page.ts";

const PLAYBOOK = { playbook: PLAYBOOK_ID } as const;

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
  { gap, problem }: ProblemChain,
  { pages }: Pick<ClientSnapshot, "pages">,
): string | null {
  const planPage = pages.find((p) => p.pageType === "executable-plan");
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

function ChainRow({
  chain,
  snapshot,
  onReload,
  onCloseIteration,
}: {
  readonly chain: ProblemChain;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
  readonly onCloseIteration?: (() => void) | undefined;
}) {
  const readOnly = isStaticReadOnlyMode();
  const modelId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { problem, discussions, models, needsModel, noWork, gap } = chain;

  const run = async (change: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await change();
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  const chooseModel = (value: string) =>
    run(() => {
      const id = chainIdOf(problem.slug);
      const data = { problem: problem.slug, needsModel: value === "yes" };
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
    if (!gap && onCloseIteration) {
      return (
        <button
          type="button"
          onClick={onCloseIteration}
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
    if (readOnly) return gapText(chain);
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
    if (gap.kind === "model-unknown") {
      return (
        <label htmlFor={modelId} className="cursor-pointer font-semibold">
          Say if it needs a model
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

  const planPage = snapshot.pages.filter(
    (p) => p.pageType === "executable-plan",
  );
  const cells: Readonly<Record<Exclude<ChainPart, "problem">, ReactNode>> = {
    discuss: <PageLinks pages={discussions} />,
    model: (
      <>
        <PageLinks pages={models} />
        {!noWork && !readOnly && (
          <select
            id={modelId}
            aria-label={`Model for ${problem.title}`}
            disabled={busy}
            value={needsModel === undefined ? "" : needsModel ? "yes" : "no"}
            onChange={(e) => void chooseModel(e.target.value)}
            className="at-input mt-1 px-1.5 py-1 text-xs"
          >
            {needsModel === undefined && <option value="">Choose</option>}
            <option value="yes">Needs a model</option>
            <option value="no">Needs none</option>
          </select>
        )}
      </>
    ),
    plan: chain.steps.length > 0 && <PageLinks pages={planPage} />,
  };

  return (
    <tr
      className="at-border-subtle border-b align-top last:border-b-0"
      data-atelier-component="chain-row"
    >
      <th scope="row" className="p-3 text-left font-normal">
        <InitiativeLink path={`/pages/${problem.slug}`} className={LINK}>
          {problem.title}
        </InitiativeLink>
        {chain.parts.problem !== "done" && (
          <div className="mt-1">
            <PartState chain={chain} part="problem" />
          </div>
        )}
      </th>
      {(["discuss", "model", "plan"] as const).map((part) => (
        <td key={part} className="space-y-1 p-3">
          <PartState chain={chain} part={part} />
          <div className="at-text-support">{cells[part]}</div>
        </td>
      ))}
      <td className="space-y-1 p-3">
        {next()}
        {error && (
          <p role="alert" style={{ color: "var(--danger-text)" }}>
            {error}
          </p>
        )}
      </td>
    </tr>
  );
}

export function ChainList({
  snapshot,
  onReload,
  onCloseIteration,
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
          Each problem has a chain: its discussion, a model if it needs one, and
          the steps of the plan. The last column has what is missing first.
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
                      <th key={name} scope="col" className="p-3 font-semibold">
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
                    onCloseIteration={onCloseIteration}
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

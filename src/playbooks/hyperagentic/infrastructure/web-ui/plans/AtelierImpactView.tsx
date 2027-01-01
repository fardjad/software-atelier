import { Pencil } from "lucide-react";
import { useState } from "react";
import {
  ClaimTimeChart,
  type ClientSnapshot,
  ImpactTiles,
  impactTilesOf,
  mayDo,
  PhaseCommentsChart,
  useDraft,
} from "../../../../../client.ts";
import type { EvaluatedImpact } from "../../../../../model/index.ts";
import type { Decision } from "../../../model/decisions/index.ts";
import {
  assessmentOf,
  deriveOutcome,
  type ExecutablePlan,
  measuresOf,
  type PlanMeasure,
  scoreOf,
  workMeasures,
} from "../../../model/plans/index.ts";
import {
  CheckMeasuresButton,
  MeasureEditor,
  MeasureList,
  MeasureScore,
  OutcomeBadge,
} from "./MeasureParts.tsx";

export function impactBadge(snapshot: ClientSnapshot) {
  const values = [
    ...measuresOf(snapshot.records),
    ...workMeasures(snapshot.impact.numbers),
  ];
  const { met, evaluated } = scoreOf(values);
  const outcome =
    assessmentOf(snapshot.records)?.outcome ?? deriveOutcome(values);
  return (
    <span
      className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]"
      style={
        outcome === "validated"
          ? {
              backgroundColor: "var(--positive-subtle)",
              color: "var(--positive-text)",
            }
          : outcome === "partial"
            ? {
                backgroundColor: "var(--warn-subtle)",
                borderColor: "var(--warn-border)",
                color: "var(--warn-text)",
              }
            : undefined
      }
    >
      {met}/{evaluated}
    </span>
  );
}

export function AtelierImpactView({
  report,
  snapshot,
  onReload,
  initialTab,
}: {
  readonly report: EvaluatedImpact;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
  readonly initialTab?: "initiative";
}) {
  const [savedTab, setSavedTab] = useDraft<"initiative" | "atelier">(
    "impact-tab",
    "initiative",
  );
  const [requestedTab, setRequestedTab] = useState(initialTab);
  const tab = requestedTab ?? savedTab;
  const setTab = (next: typeof tab) => {
    setRequestedTab(undefined);
    setSavedTab(next);
  };
  const [editing, setEditing] = useState(false);
  const { initiative, playbook, records } = snapshot;

  const own = measuresOf(records);
  const assessment = assessmentOf(records);
  const calculated = workMeasures(report.numbers);
  const outcome = assessment?.outcome ?? deriveOutcome([...own, ...calculated]);
  const ownScore = scoreOf(own);
  const calculatedScore = scoreOf(calculated);

  const oneWay = (records.decisions ?? [])
    .map((r) => r.data as unknown as Decision)
    .filter((d) => d.status !== "replaced" && d.reversalCost === "one-way");
  const accepted = oneWay.filter((d) => d.status === "accepted").length;
  const plan = records.plan?.[0]?.data as unknown as ExecutablePlan | undefined;
  const hints = new Map<
    string,
    Pick<PlanMeasure, "dataSource" | "extractionTool">
  >(
    (plan?.measures ?? []).map(({ id, dataSource, extractionTool }) => [
      id,
      {
        ...(dataSource ? { dataSource } : {}),
        ...(extractionTool ? { extractionTool } : {}),
      },
    ]),
  );

  const tabs = [
    {
      id: "initiative",
      label: `Measures of the initiative (${ownScore.met}/${own.length})`,
    },
    {
      id: "atelier",
      label: `Work in Atelier (${calculatedScore.met}/${calculated.length})`,
    },
  ] as const;

  return (
    <div
      className="mx-auto max-w-4xl space-y-6 pb-8"
      data-atelier-component="atelier-impact-view"
    >
      <div className="at-surface border p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-bold tracking-tight">
                Atelier Impact
              </h2>
              <OutcomeBadge outcome={outcome} />
            </div>
            <p className="at-text-muted mt-1 text-xs">
              {initiative.title} · Whether the plans achieved what you wanted,
              and how the work in Atelier goes.
            </p>
          </div>
          {(mayDo("send-work") || mayDo("write")) && (
            <div className="flex flex-wrap items-center gap-2">
              {mayDo("send-work") && (
                <CheckMeasuresButton snapshot={snapshot} />
              )}
              {!editing && mayDo("write") && (
                <button
                  type="button"
                  onClick={() => {
                    setTab("initiative");
                    setEditing(true);
                  }}
                  className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit measures
                </button>
              )}
            </div>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Impact sections"
          className="at-border-subtle mt-5 flex flex-wrap gap-2 border-t pt-4"
        >
          {tabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-atelier-component={`impact-tab-${id}`}
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 text-xs font-semibold transition ${
                tab === id ? "at-btn-primary" : "at-btn-secondary"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "initiative" ? (
        <>
          <div
            className="at-surface scroll-mt-20 border p-6"
            id="assessment-default"
          >
            <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
              <MeasureScore {...ownScore} />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="at-text-muted text-xs font-semibold tracking-wider uppercase">
                  {initiative.title}
                </div>
                <p className="at-text-support text-sm leading-relaxed">
                  {assessment?.summary || "There is no summary yet."}
                </p>
              </div>
            </div>
          </div>

          <div className="at-surface border p-6">
            <h3 className="text-sm font-semibold">Measures</h3>
            <p className="at-text-muted mt-0.5 mb-5 text-xs">
              Each one has a target, a time, and what came of it.
            </p>
            {editing ? (
              <MeasureEditor
                measures={own}
                summary={assessment?.summary ?? ""}
                {...(assessment?.outcome
                  ? { outcome: assessment.outcome }
                  : {})}
                records={records}
                onSaved={onReload}
                onClose={() => setEditing(false)}
              />
            ) : own.length === 0 ? (
              <p className="at-text-muted text-xs">
                There are no measures yet. Add them to the plan, or with{" "}
                <strong>Edit measures</strong>.
              </p>
            ) : (
              <MeasureList
                measures={own}
                hints={hints}
                savedBy={
                  new Map(
                    (records.measures ?? []).map((r) => [r.id, r.updatedBy]),
                  )
                }
                anchors
              />
            )}
          </div>
        </>
      ) : (
        <>
          <div className="at-surface border p-6">
            <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
              <MeasureScore {...calculatedScore} />
              <p className="at-text-support min-w-0 flex-1 text-sm leading-relaxed">
                Where you commented, how fast agents picked up signals, and how
                much is drifted.
              </p>
            </div>
            <div className="at-border-subtle mt-6 border-t pt-5">
              <ImpactTiles
                tiles={[
                  {
                    label: "One-Way Doors",
                    value: `${accepted}/${oneWay.length}`,
                    detail:
                      accepted === oneWay.length
                        ? "All accepted"
                        : `${oneWay.length - accepted} not accepted`,
                  },
                  ...impactTilesOf(report),
                ]}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <PhaseCommentsChart report={report} playbook={playbook} />
            <ClaimTimeChart report={report} />
          </div>

          <div className="at-surface border p-6">
            <h3 className="text-sm font-semibold">Measures of the work</h3>
            <p className="at-text-muted mt-0.5 mb-5 text-xs">
              Atelier calculates these from comments, signals, and drifted pages
              and records.
            </p>
            <MeasureList measures={calculated} />
          </div>
        </>
      )}
    </div>
  );
}

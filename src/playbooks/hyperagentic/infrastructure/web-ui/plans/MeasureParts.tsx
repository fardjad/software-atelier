import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  type ClientSnapshot,
  contributorUrl,
  emitSignal,
  SavedBy,
  useWarnBeforeLeaving,
  WithAgentChoice,
} from "../../../../../client.ts";
import type {
  ActorRef,
  CollectionRecordsMap,
} from "../../../../../model/index.ts";
import {
  CHECK_MEASURES_ACTION,
  type ImpactOutcome,
  type MeasureStatus,
  type PlanMeasure,
  RECORD_MEASURES_INSTRUCTIONS,
  type RecordedMeasure,
} from "../../../model/plans/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";

type MeasureHint = Pick<PlanMeasure, "dataSource" | "extractionTool">;

const OUTCOMES: Record<
  ImpactOutcome,
  {
    readonly label: string;
    readonly bg: string;
    readonly border: string;
    readonly fg: string;
  }
> = {
  validated: {
    label: "It worked",
    bg: "var(--positive-subtle)",
    border: "var(--positive-text)",
    fg: "var(--positive-text)",
  },
  partial: {
    label: "Partly worked",
    bg: "var(--warn-subtle)",
    border: "var(--warn-border)",
    fg: "var(--warn-text)",
  },
  "not-validated": {
    label: "It did not work",
    bg: "var(--danger-subtle)",
    border: "var(--danger-text)",
    fg: "var(--danger-text)",
  },
  "insufficient-data": {
    label: "Not enough results yet",
    bg: "var(--bg-subtle)",
    border: "var(--border-default)",
    fg: "var(--text-support)",
  },
};

const STATUS_BADGE: Record<
  MeasureStatus,
  {
    readonly label: string;
    readonly bg: string;
    readonly fg: string;
    readonly border: string;
  }
> = {
  met: {
    label: "Met",
    bg: "var(--positive-subtle)",
    fg: "var(--positive-text)",
    border: "var(--positive-text)",
  },
  "at-risk": {
    label: "At risk",
    bg: "var(--warn-subtle)",
    fg: "var(--warn-text)",
    border: "var(--warn-border)",
  },
  missed: {
    label: "Missed",
    bg: "var(--danger-subtle)",
    fg: "var(--danger-text)",
    border: "var(--danger-text)",
  },
  pending: {
    label: "Pending",
    bg: "var(--bg-subtle)",
    fg: "var(--text-muted)",
    border: "var(--border-subtle)",
  },
};

/** How many of the measures that have a result were met. */
export function MeasureScore({
  met,
  evaluated,
}: {
  readonly met: number;
  readonly evaluated: number;
}) {
  const pct = evaluated === 0 ? 0 : Math.round((met / evaluated) * 100);
  const r = 38;
  const circ = 2 * Math.PI * r;
  const dash = (pct / 100) * circ;
  const stroke =
    evaluated === 0
      ? "var(--border-default)"
      : pct >= 85
        ? "var(--positive-text)"
        : pct >= 40
          ? "var(--warn-text)"
          : "var(--danger-text)";

  return (
    <svg
      width="96"
      height="96"
      viewBox="0 0 96 96"
      className="shrink-0"
      role="img"
      aria-label={`Score ${pct}%`}
    >
      <circle
        cx="48"
        cy="48"
        r={r}
        fill="none"
        stroke="var(--border-subtle)"
        strokeWidth="6"
      />
      <circle
        cx="48"
        cy="48"
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="6"
        strokeDasharray={`${dash} ${circ - dash}`}
        transform="rotate(-90 48 48)"
      />
      <text
        x="48"
        y="46"
        textAnchor="middle"
        fontSize="18"
        fontWeight="700"
        fill="var(--text-default)"
      >
        {evaluated === 0 ? "—" : `${pct}%`}
      </text>
      <text
        x="48"
        y="61"
        textAnchor="middle"
        fontSize="11"
        fill="var(--text-muted)"
      >
        {met} of {evaluated} met
      </text>
    </svg>
  );
}

/** What the measures say about the initiative as a whole. */
export function OutcomeBadge({ outcome }: { readonly outcome: ImpactOutcome }) {
  const meta = OUTCOMES[outcome];
  return (
    <span
      className="inline-flex items-center gap-1.5 border px-2.5 py-0.5 text-xs font-semibold"
      style={{
        backgroundColor: meta.bg,
        borderColor: meta.border,
        color: meta.fg,
      }}
    >
      {outcome === "validated" ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : outcome === "not-validated" || outcome === "partial" ? (
        <AlertTriangle className="h-3.5 w-3.5" />
      ) : (
        <Activity className="h-3.5 w-3.5" />
      )}
      {meta.label}
    </span>
  );
}

/** Asks an agent to find out the results of the measures. */
export function CheckMeasuresButton({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  return (
    <WithAgentChoice
      snapshot={snapshot}
      auto={{ action: CHECK_MEASURES_ACTION }}
    >
      {(choice) => (
        <button
          type="button"
          onClick={() =>
            void emitSignal({
              signalTarget: "workspace",
              tasks: [
                {
                  action: CHECK_MEASURES_ACTION,
                  ...choice,
                  target: {
                    kind: "page",
                    id: "impact",
                    label: "Atelier Impact",
                  },
                  message: `Find out the result of each measure in the plan. ${RECORD_MEASURES_INSTRUCTIONS}`,
                },
              ],
            })
          }
          className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Check measures with an agent
        </button>
      )}
    </WithAgentChoice>
  );
}

export function MeasureList({
  measures,
  hints,
  savedBy,
  anchors = false,
}: {
  readonly measures: readonly RecordedMeasure[];
  /** What is known about a measure besides its result, by its id. */
  readonly hints?: ReadonlyMap<string, MeasureHint> | undefined;
  /** Who saved the result of a measure last, by its id. */
  readonly savedBy?: ReadonlyMap<string, ActorRef | undefined>;
  readonly anchors?: boolean;
}) {
  return (
    <div className="at-border-subtle divide-y">
      {measures.map((m) => {
        const badge = STATUS_BADGE[m.status];
        const hint = hints?.get(m.id);
        const dataSource = m.dataSource ?? hint?.dataSource;
        const extractionTool = m.extractionTool ?? hint?.extractionTool;
        return (
          <div
            key={m.id}
            id={anchors ? `measures-${m.id}` : undefined}
            className="at-border-subtle scroll-mt-20 py-4 first:pt-0 last:pb-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="text-sm font-medium"
                style={{ color: "var(--text-default)" }}
              >
                {m.name}
              </span>
              <span
                className="border px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: badge.bg,
                  color: badge.fg,
                  borderColor: badge.border,
                }}
              >
                {badge.label}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-xs">
              {m.baseline && (
                <span className="at-text-muted">
                  Baseline:{" "}
                  <span className="at-text-support">{m.baseline}</span>
                </span>
              )}
              <span className="at-text-muted">
                Target: <span className="at-text-support">{m.target}</span>
              </span>
              <span className="at-text-muted">
                Observed:{" "}
                <span
                  className="font-medium"
                  style={{ color: "var(--text-default)" }}
                >
                  {m.observed || "—"}
                </span>
              </span>
              {m.timeframe && (
                <span className="at-text-muted">
                  Window: <span className="at-text-support">{m.timeframe}</span>
                </span>
              )}
            </div>
            {(dataSource || extractionTool) && (
              <div className="at-text-muted mt-1.5 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px]">
                {dataSource && <span>Source: {dataSource}</span>}
                {extractionTool && <span>Extract: {extractionTool}</span>}
              </div>
            )}
            {m.evidence && (
              <div className="at-text-muted mt-1 text-[11px]">{m.evidence}</div>
            )}
            <SavedBy className="mt-1" names={{ Saved: savedBy?.get(m.id) }} />
          </div>
        );
      })}
    </div>
  );
}

/** Changes the measures that the user or an agent entered, and the outcome. */
export function MeasureEditor({
  measures,
  summary: initialSummary,
  outcome,
  records,
  onSaved,
  onClose,
}: {
  readonly measures: readonly RecordedMeasure[];
  readonly summary: string;
  readonly outcome?: ImpactOutcome;
  readonly records: CollectionRecordsMap;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  useWarnBeforeLeaving(true);
  const [summary, setSummary] = useState(initialSummary);
  const [ownOutcome, setOwnOutcome] = useState<ImpactOutcome | "auto">(
    outcome ?? "auto",
  );
  const [draftMeasures, setDraftMeasures] = useState(() => [...measures]);
  const [revisions] = useState(() => ({
    assessment: records.assessment?.[0]?.revision,
    measures: Object.fromEntries(
      (records.measures ?? []).map(({ id, revision }) => [id, revision]),
    ),
  }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch(contributorUrl(PLAYBOOK, "impact"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary: summary.trim(),
          ...(ownOutcome === "auto" ? {} : { outcome: ownOutcome }),
          measures: draftMeasures.filter(
            (m) => m.name.trim() && m.target.trim(),
          ),
          revisions,
        }),
      });
      if (!response.ok) {
        const { error } = (await response.json()) as { error: string };
        throw new Error(error);
      }
      onSaved();
      onClose();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const addMeasure = () => {
    setDraftMeasures((prev) => [
      ...prev,
      {
        id: `m-${crypto.randomUUID().slice(0, 8)}`,
        name: "",
        target: "",
        observed: "",
        status: "pending",
      },
    ]);
  };

  const updateMeasure = (idx: number, patch: Partial<RecordedMeasure>) => {
    setDraftMeasures((prev) =>
      prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    );
  };

  const removeMeasure = (idx: number) => {
    setDraftMeasures((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={addMeasure}
          className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
        >
          <Plus className="h-3.5 w-3.5" />
          Add
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="at-btn-primary inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
        >
          <X className="h-3.5 w-3.5" />
          Cancel
        </button>
      </div>
      {saveError && (
        <p role="alert" className="text-xs">
          {saveError}
        </p>
      )}
      <div className="mt-5 space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block md:col-span-2">
            <span className="at-text-muted mb-1 block text-xs font-medium">
              Summary
            </span>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What worked, and what did not?"
              className="at-input w-full p-2.5 text-sm leading-relaxed"
            />
          </label>
          <label className="block">
            <span className="at-text-muted mb-1 block text-xs font-medium">
              Outcome
            </span>
            <select
              value={ownOutcome}
              onChange={(e) =>
                setOwnOutcome(e.target.value as ImpactOutcome | "auto")
              }
              className="at-input w-full px-2.5 py-2 text-xs"
            >
              <option value="auto">From the measures</option>
              <option value="validated">It worked</option>
              <option value="partial">Partly worked</option>
              <option value="not-validated">It did not work</option>
              <option value="insufficient-data">Not enough results yet</option>
            </select>
          </label>
        </div>

        <div className="space-y-3">
          {draftMeasures.map((m, idx) => (
            <div
              key={m.id}
              className="at-subtle grid grid-cols-1 gap-2.5 border p-3.5 md:grid-cols-12"
            >
              <input
                value={m.name}
                onChange={(e) => updateMeasure(idx, { name: e.target.value })}
                placeholder="Measure name"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-4"
              />
              <input
                value={m.target}
                onChange={(e) => updateMeasure(idx, { target: e.target.value })}
                placeholder="Target"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-3"
              />
              <input
                value={m.observed}
                onChange={(e) =>
                  updateMeasure(idx, { observed: e.target.value })
                }
                placeholder="Result"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-3"
              />
              <select
                value={m.status}
                onChange={(e) =>
                  updateMeasure(idx, {
                    status: e.target.value as MeasureStatus,
                  })
                }
                className="at-input px-2 py-1.5 text-xs md:col-span-1"
              >
                <option value="met">Met</option>
                <option value="at-risk">At risk</option>
                <option value="missed">Missed</option>
                <option value="pending">Pending</option>
              </select>
              <button
                type="button"
                onClick={() => removeMeasure(idx)}
                className="at-btn-secondary flex items-center justify-center px-2 py-1.5 text-xs md:col-span-1"
                aria-label="Remove measure"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <input
                value={m.evidence ?? ""}
                onChange={(e) =>
                  updateMeasure(idx, { evidence: e.target.value })
                }
                placeholder="Evidence, or a command that checks it (optional)"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-12"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

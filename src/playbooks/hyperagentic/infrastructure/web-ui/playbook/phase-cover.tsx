import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Inbox,
  type LucideIcon,
  Plus,
  Pyramid,
} from "lucide-react";
import type { ReactNode } from "react";
import { mayDo, type PlaybookViewsSpec } from "../../../../../client.ts";
import { evaluatePhaseCompletion } from "../../../../../model/index.ts";

/** Leads to a view of the phase that is easy to miss below its pages. */
function RecordsCard({
  icon: Icon,
  label,
  onOpen,
  children,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <div className="at-text-muted mb-2 font-mono text-[10px] font-bold tracking-wider uppercase">
        Records
      </div>
      <button
        type="button"
        onClick={onOpen}
        className="at-surface flex w-full max-w-md cursor-pointer items-center justify-between gap-3 border p-4 text-left hover:opacity-90"
      >
        <div>
          <div className="inline-flex items-center gap-1.5 text-sm font-semibold">
            <Icon className="h-4 w-4 opacity-80" />
            {label}
          </div>
          <p className="at-text-muted mt-1 text-xs">{children}</p>
        </div>
        <ArrowRight className="at-text-muted h-4 w-4 shrink-0" />
      </button>
    </div>
  );
}

export const PhaseCover: NonNullable<PlaybookViewsSpec["phaseCover"]> = ({
  phase,
  snapshot,
  pages,
  onOpenPage,
  onNewPage,
  onOpenView,
}) => {
  const completion = evaluatePhaseCompletion(phase, {
    phase: phase.id,
    pages: snapshot.pages,
    records: snapshot.records,
  });
  const sourcesCount = snapshot.records.sources?.length ?? 0;
  const hasTests = (snapshot.records.tests?.length ?? 0) > 0;

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-8">
      <div className="at-surface border p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="at-text-muted font-mono text-[10px] tracking-wider uppercase">
              Phase
            </div>
            <h2 className="mt-0.5 text-lg font-bold">{phase.label}</h2>
            <p className="at-text-support mt-1.5 text-sm">{phase.cover.goal}</p>
          </div>
          {mayDo("write") && (
            <button
              type="button"
              onClick={onNewPage}
              className="at-btn-primary inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              New page{" "}
            </button>
          )}
        </div>
      </div>

      <div>
        <div className="at-text-muted mb-2 font-mono text-[10px] font-bold tracking-wider uppercase">
          Pages ({pages.length})
        </div>
        {pages.length === 0 ? (
          <div className="at-subtle at-text-muted border border-dashed p-5 text-xs">
            No pages in this phase yet. Choose <strong>New page</strong> to
            start.
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {pages.map((p) => (
              <button
                key={p.slug}
                type="button"
                onClick={() => onOpenPage(p.slug)}
                className="at-surface cursor-pointer border p-4 text-left hover:opacity-90"
              >
                <div className="text-sm font-semibold">{p.title}</div>
                <p className="at-text-support mt-1 text-xs">{p.summary}</p>
              </button>
            ))}
          </div>
        )}
      </div>

      {phase.id === "discover" && (
        <RecordsCard
          icon={Inbox}
          label="Sources"
          onOpen={() => onOpenView("sources")}
        >
          {sourcesCount} source{sourcesCount === 1 ? "" : "s"}. Add notes,
          links, and files as evidence.
        </RecordsCard>
      )}
      {phase.id === "model" && (
        <RecordsCard
          icon={Pyramid}
          label="Tests"
          onOpen={() => onOpenView("tests")}
        >
          {hasTests
            ? "How healthy the tests of your project are, as a test pyramid."
            : "Nobody imported the tests of your project yet. An agent can do it."}
        </RecordsCard>
      )}

      <div className="at-surface border p-5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="at-text-muted font-mono text-[10px] font-bold tracking-wider uppercase">
            Completion criteria
          </span>
          <span className="font-mono font-semibold">
            {completion.metCount}/{completion.totalCount} ({completion.percent}
            %)
          </span>
        </div>
        <div className="at-subtle mt-2 h-1.5 w-full overflow-hidden">
          <div
            className="h-full transition-all"
            style={{
              width: `${completion.percent}%`,
              backgroundColor:
                completion.percent === 100
                  ? "var(--positive-text)"
                  : "var(--accent-bg)",
            }}
          />
        </div>
        <div className="mt-4 space-y-2">
          {completion.criteria.map((c) => (
            <div
              key={c.id}
              className="at-subtle flex items-center justify-between gap-2 border px-3 py-2 text-xs"
            >
              <span className="inline-flex items-center gap-2">
                {c.met ? (
                  <CheckCircle2
                    className="h-3.5 w-3.5"
                    style={{ color: "var(--positive-text)" }}
                  />
                ) : (
                  <Circle className="at-text-muted h-3.5 w-3.5" />
                )}
                {c.label}
              </span>
              <span className="at-text-muted font-mono text-[10px]">
                {c.detail}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

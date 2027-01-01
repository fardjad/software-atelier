import { useState } from "react";
import type { AgentsState, TaskGroup } from "../../protocol/agents.ts";
import { isOverDay, settingsOf } from "../../protocol/agents.ts";
import { AdminOnly } from "../access/AdminOnly.tsx";
import { useIsAdmin } from "../access/session.ts";
import { patchInitiative } from "../api.ts";
import { agentName, formatCost, formatTokens } from "./shared.tsx";
import { agentsSource } from "./source.ts";

export function AgentCosts({
  state,
  onOpenTask,
}: {
  readonly state: AgentsState;
  readonly onOpenTask: (id: string) => void;
}) {
  const started = state.groups.filter((s) => s.startedAt);
  const { usage } = state;
  const rows = Object.entries(usage.roles)
    .map(([id, totals]) => ({ id, ...totals }))
    .sort((a, b) => b.cost - a.cost);
  const highest = Math.max(...rows.map((r) => r.cost), 0.0001);
  // A helper counts toward the task that asked for it.
  const groups = started
    .filter((s) => !s.parentId)
    .map((s) => ({
      group: s,
      cost:
        s.cost === null
          ? null
          : s.cost + total(started.filter((c) => c.parentId === s.id)),
    }))
    .sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1));

  return (
    <div className="space-y-6" data-atelier-component="agents-costs">
      <p className="text-sm">
        <span className="text-2xl font-bold">
          {formatCost(usage.total.cost)}
        </span>{" "}
        <span className="at-text-support">
          in this initiative
          {usage.total.unknown > 0 &&
            `, without ${usage.total.unknown} ${usage.total.unknown === 1 ? "request" : "requests"} of unknown cost`}
        </span>
      </p>
      <DayLimit state={state} />
      <section data-atelier-component="agents-costs-by-agent">
        <h3 className="mb-1.5 text-sm font-semibold">By role</h3>
        <div className="at-surface overflow-x-auto border">
          <table className="w-full text-left text-sm">
            <thead className="at-text-muted text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">Role</th>
                <th className="w-2/5 px-3 py-2 font-medium">Cost</th>
                <th className="px-3 py-2 text-right font-medium">Input</th>
                <th className="px-3 py-2 text-right font-medium">Cached</th>
                <th className="px-3 py-2 text-right font-medium">Output</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r) => (
                <tr key={r.id} className="at-border-subtle border-t">
                  <td className="px-3 py-2">
                    <span className="font-semibold">
                      {agentName(state, r.id)}
                    </span>
                    <span className="at-text-muted block text-xs">
                      {settingsOf(state, r.id)?.model}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="block">
                      {r.unknown > 0 && r.cost === 0
                        ? "Unknown"
                        : formatCost(r.cost)}
                    </span>
                    <span
                      className="mt-1 block h-1.5"
                      style={{
                        width: `${(r.cost / highest) * 100}%`,
                        backgroundColor: "var(--accent-bg)",
                      }}
                    />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {formatTokens(r.input)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {Math.round((r.cached / Math.max(1, r.input)) * 100)}%
                  </td>
                  <td className="px-3 py-2 text-right">
                    {formatTokens(r.output)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section data-atelier-component="agents-costs-by-task">
        <h3 className="mb-1.5 text-sm font-semibold">By task</h3>
        <ul className="at-surface divide-y divide-[var(--border-subtle)] border text-sm">
          {groups.map(({ group, cost }) => (
            <li key={group.id}>
              <button
                type="button"
                className="flex w-full items-baseline justify-between gap-4 px-3 py-2 text-left hover:bg-[var(--bg-subtle)]"
                onClick={() => onOpenTask(group.id)}
              >
                <span className="min-w-0 truncate">
                  {group.title}{" "}
                  <span className="at-text-muted text-xs">
                    {agentName(state, group.roleId)}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">
                  {cost === null ? "Unknown" : formatCost(cost)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <p className="at-text-support text-xs">
        External agents do not report their cost, so they are not included.
      </p>
    </div>
  );
}

function total(groups: readonly TaskGroup[]): number {
  return groups.reduce((sum, s) => sum + (s.cost ?? 0), 0);
}

/** What the agents may cost each day, and how much of that is left. */
function DayLimit({ state }: { readonly state: AgentsState }) {
  const { usage, dayLimit } = state;
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const value = typed ?? (dayLimit === null ? "" : String(dayLimit));
  const isOver = isOverDay(state);
  const isAdmin = useIsAdmin();
  return (
    <section
      className="at-surface border p-3"
      data-atelier-component="agents-day-limit"
    >
      <AdminOnly>
        <form
          className="flex flex-wrap items-center gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setProblem("");
            patchInitiative({
              agentLimitPerDay: value === "" ? null : Number(value),
            }).then(
              () => setTyped(null),
              (err: Error) => setProblem(`Not saved: ${err.message}`),
            );
          }}
        >
          <label className="mr-auto flex flex-wrap items-center gap-x-6 gap-y-2">
            <span>
              <span className="block text-sm font-semibold">
                Limit for each day, in dollars
              </span>
              <span className="at-text-support mt-0.5 block text-xs">
                At this limit, running tasks finish and no new one starts. Leave
                it empty for no limit. Unknown costs do not count.
              </span>
            </span>
            <input
              type="number"
              min={0.01}
              step="0.01"
              className="at-input w-28 px-2 py-1 text-sm"
              value={value}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="at-btn-secondary px-2.5 py-1 text-xs"
            disabled={typed === null}
          >
            Save
          </button>
        </form>
      </AdminOnly>
      <p className="mt-2 text-sm" role={isOver ? "alert" : undefined}>
        {formatCost(usage.today)} today
        {dayLimit !== null &&
          usage.allowedToday > 0 &&
          `, and you allowed ${formatCost(usage.allowedToday)} more than the limit`}
        {isOver && dayLimit !== null && (
          <>
            . No new task starts until tomorrow.{" "}
            {isAdmin && (
              <button
                type="button"
                className="at-btn-secondary px-2 py-0.5 text-xs"
                onClick={() =>
                  agentsSource.act({
                    type: "allow-today",
                    // Counts from what they used already, which can be more than the limit.
                    amount: usage.today - usage.allowedToday,
                  })
                }
              >
                Allow {formatCost(dayLimit)} more today
              </button>
            )}
          </>
        )}
      </p>
      {problem && (
        <p role="alert" className="mt-1 text-xs">
          {problem}
        </p>
      )}
    </section>
  );
}

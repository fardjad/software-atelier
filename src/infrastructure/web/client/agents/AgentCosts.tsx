import type { AgentsState, TaskGroup } from "../../../agents/model.ts";
import { settingsOf } from "../../../agents/model.ts";
import { agentName, formatCost, formatTokens } from "./shared.tsx";

export function AgentCosts({
  state,
  onOpenTask,
}: {
  readonly state: AgentsState;
  readonly onOpenTask: (id: string) => void;
}) {
  const started = state.groups.filter((s) => s.startedAt);
  const rows = state.agents
    .map((agent) => {
      const own = started.filter((s) => s.agentId === agent.id);
      return {
        agent,
        own,
        cost: total(own),
        unknown: own.some((s) => s.cost === null),
        input: own.reduce((n, s) => n + s.tokens.input, 0),
        cached: own.reduce((n, s) => n + s.tokens.cached, 0),
        output: own.reduce((n, s) => n + s.tokens.output, 0),
      };
    })
    .filter((r) => r.own.length > 0)
    .sort((a, b) => b.cost - a.cost);
  const highest = Math.max(...rows.map((r) => r.cost), 0.0001);
  const unknown = started.filter((s) => s.cost === null).length;
  // A scout counts toward the task that asked for it.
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
        <span className="text-2xl font-bold">{formatCost(total(started))}</span>{" "}
        <span className="at-text-support">
          in this initiative
          {unknown > 0 &&
            `, without ${unknown} ${unknown === 1 ? "task" : "tasks"} of unknown cost`}
        </span>
      </p>
      <section data-atelier-component="agents-costs-by-agent">
        <h3 className="mb-1.5 text-sm font-semibold">By agent</h3>
        <div className="at-surface overflow-x-auto border">
          <table className="w-full text-left text-sm">
            <thead className="at-text-muted text-xs">
              <tr>
                <th className="px-3 py-2 font-medium">Agent</th>
                <th className="w-2/5 px-3 py-2 font-medium">Cost</th>
                <th className="px-3 py-2 text-right font-medium">Input</th>
                <th className="px-3 py-2 text-right font-medium">Cached</th>
                <th className="px-3 py-2 text-right font-medium">Output</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((r) => (
                <tr key={r.agent.id} className="at-border-subtle border-t">
                  <td className="px-3 py-2">
                    <span className="font-semibold">{r.agent.name}</span>
                    <span className="at-text-muted block text-xs">
                      {settingsOf(state, r.agent.id)?.model}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="block">
                      {r.unknown && r.cost === 0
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
                    {agentName(state, group.agentId)}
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
        Agents that you run yourself do not report their cost, so they are not
        included.
      </p>
    </div>
  );
}

function total(groups: readonly TaskGroup[]): number {
  return groups.reduce((sum, s) => sum + (s.cost ?? 0), 0);
}

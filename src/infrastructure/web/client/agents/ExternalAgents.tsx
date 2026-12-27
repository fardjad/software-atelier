/** The agents that the user runs. Atelier knows only what their listeners say. */
import { X } from "lucide-react";
import { useState } from "react";
import {
  type ClientSnapshot,
  forgetExternalAgent,
  isStaticReadOnlyMode,
} from "../api.ts";
import { STATUS_LABEL } from "../components/AgentChoice.tsx";
import { ConnectAgent } from "./ConnectAgent.tsx";

export function ExternalAgents({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  const [error, setError] = useState<string | null>(null);
  const agents = snapshot.agents?.external ?? [];
  const workOf = (id: string) => {
    for (const signal of snapshot.signals) {
      if (signal.initiativeId !== snapshot.activeInitiativeId) continue;
      const i = signal.tasks?.findIndex(
        (t) => t.status === "running" && t.agent === id && !t.instance,
      );
      const item = i === undefined ? undefined : signal.items[i];
      if (item) return item.target?.label ?? item.message;
    }
    return undefined;
  };
  return (
    <section data-atelier-component="external-agents">
      <h3 className="mb-1.5 text-sm font-semibold">Your own agents</h3>
      {agents.length === 0 ? (
        <p className="at-text-support text-sm">
          An agent that you run yourself, such as Claude Code, appears here when
          it listens for this initiative.
        </p>
      ) : (
        <ul className="at-surface divide-y divide-[var(--border-subtle)] border">
          {agents.map((a) => {
            const work = a.status === "working" ? workOf(a.id) : undefined;
            return (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{a.name}</p>
                  <p className="at-text-support truncate text-xs">
                    {a.capabilities
                      ? `Can: ${a.capabilities.join(", ")}`
                      : "Can do everything"}
                    {a.target ? ` · Only ${a.target} signals` : ""}
                    {work ? ` · ${work}` : ""}
                  </p>
                </div>
                <span
                  className="shrink-0 text-xs"
                  style={{
                    color:
                      a.status === "away"
                        ? "var(--text-muted)"
                        : a.status === "working"
                          ? "var(--accent-text)"
                          : "var(--positive-text)",
                  }}
                >
                  {STATUS_LABEL[a.status]}
                </span>
                {a.status === "away" && (
                  <button
                    type="button"
                    title="Remove it from this list. It comes back when it listens again."
                    aria-label={`Remove ${a.name}`}
                    className="at-text-muted shrink-0 p-0.5 hover:opacity-70"
                    onClick={() => {
                      setError(null);
                      forgetExternalAgent(a.id).catch((err) =>
                        setError(
                          err instanceof Error ? err.message : String(err),
                        ),
                      );
                    }}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!isStaticReadOnlyMode() && <ConnectAgent snapshot={snapshot} />}
      {error && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </section>
  );
}

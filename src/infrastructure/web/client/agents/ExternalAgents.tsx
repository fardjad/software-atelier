/** The agents that the user runs. Atelier knows only what their listeners say. */
import { Pencil, X } from "lucide-react";
import { useState } from "react";
import type { ExternalAgentState } from "../../../../model/index.ts";
import {
  type ClientSnapshot,
  changeExternalAgent,
  forgetExternalAgent,
  isStaticReadOnlyMode,
} from "../api.ts";
import { STATUS_LABEL } from "../components/AgentChoice.tsx";
import { CapabilityChoice } from "./CapabilityChoice.tsx";
import { ConnectAgent } from "./ConnectAgent.tsx";

export function ExternalAgents({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  const [error, setError] = useState<string | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const readOnly = isStaticReadOnlyMode();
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
            if (a.id === edited) {
              return (
                <li key={a.id} className="px-3 py-2">
                  <EditAgent
                    snapshot={snapshot}
                    agent={a}
                    onClose={() => setEdited(null)}
                  />
                </li>
              );
            }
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
                {!readOnly && (
                  <button
                    type="button"
                    title="Change its name and what it does"
                    aria-label={`Change ${a.name}`}
                    className="at-text-muted shrink-0 p-0.5 hover:opacity-70"
                    onClick={() => setEdited(a.id)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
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
      {!readOnly && <ConnectAgent snapshot={snapshot} />}
      {error && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </section>
  );
}

function EditAgent({
  snapshot,
  agent,
  onClose,
}: {
  readonly snapshot: ClientSnapshot;
  readonly agent: ExternalAgentState;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState(agent.name);
  const [can, setCan] = useState<readonly string[]>(agent.capabilities ?? []);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-3 text-sm"
      data-atelier-component="edit-external-agent"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        changeExternalAgent(agent.id, { name, capabilities: can }).then(
          onClose,
          (err) => setError(err instanceof Error ? err.message : String(err)),
        );
      }}
    >
      <label className="flex items-center gap-2">
        Name
        <input
          className="at-input min-w-0 flex-1 border px-2 py-1 text-sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <CapabilityChoice snapshot={snapshot} value={can} onChange={setCan} />
      <p className="at-text-support text-xs">
        This applies at once, and the agent does not have to connect again. In
        commands it is still called{" "}
        <code className="font-mono">{agent.id}</code>.
      </p>
      {error && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!name.trim()}
          className="at-btn-primary px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50"
        >
          Save
        </button>
        <button
          type="button"
          onClick={onClose}
          className="at-btn-secondary px-2.5 py-1.5 text-xs font-semibold"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

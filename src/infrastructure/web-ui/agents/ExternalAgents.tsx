/** The agents that the user runs. Atelier knows only what their listeners say. */
import { Pencil, X } from "lucide-react";
import { useState } from "react";
import {
  commandNameOf,
  type ExternalAgentState,
} from "../../../model/index.ts";
import { isYours } from "../access/may-do.ts";
import { useIsAdmin } from "../access/session.ts";
import {
  type ClientSnapshot,
  changeExternalAgent,
  forgetExternalAgent,
  isStaticReadOnlyMode,
} from "../api.ts";
import { STATUS_LABEL } from "./AgentChoice.tsx";
import { ConnectAgent } from "./ConnectAgent.tsx";
import { externalAgentLabel } from "./external-agent-names.ts";
import { RoleChoice } from "./RoleChoice.tsx";
import { SharedChoice } from "./SharedChoice.tsx";

export function ExternalAgents({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  const [error, setError] = useState<string | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const readOnly = isStaticReadOnlyMode();
  const isAdmin = useIsAdmin();
  const agents = snapshot.agents?.external ?? [];
  const workOf = (id: string) => {
    for (const signal of snapshot.signals) {
      const task = signal.tasks.find(
        (t) => t.status === "running" && t.agent === id && !t.instance,
      );
      if (task) return task.target?.label ?? task.message;
    }
    return undefined;
  };
  return (
    <section data-atelier-component="external-agents">
      <h3 className="mb-1.5 text-sm font-semibold">External agents</h3>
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
            const isOwn = !a.owner || isYours(a.owner);
            const work = a.status === "working" ? workOf(a.id) : undefined;
            return (
              <li key={a.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">
                    {externalAgentLabel(a)}
                  </p>
                  <p className="at-text-support truncate text-xs">
                    {a.owner && (a.shared ? "Shared · " : "Private · ")}
                    {a.roles ? `Roles: ${a.roles.join(", ")}` : "All roles"}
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
                {!readOnly && isOwn && (
                  <button
                    type="button"
                    title={`Change its name and roles${a.owner ? ", and who can send it work" : ""}`}
                    aria-label={`Change ${a.name}`}
                    className="at-text-muted shrink-0 p-0.5 hover:opacity-70"
                    onClick={() => setEdited(a.id)}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
                {!readOnly && a.status === "away" && (isOwn || isAdmin) && (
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
  const [roles, setRoles] = useState<readonly string[]>(agent.roles ?? []);
  const [shared, setShared] = useState(agent.shared ?? false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-3 text-sm"
      data-atelier-component="edit-external-agent"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        changeExternalAgent(agent.id, { name, roles, shared }).then(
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
      <RoleChoice snapshot={snapshot} value={roles} onChange={setRoles} />
      {agent.owner && <SharedChoice value={shared} onChange={setShared} />}
      <p className="at-text-support text-xs">
        This applies at once, and the agent does not have to connect again. In
        commands it is still called{" "}
        <code className="font-mono">{commandNameOf(agent.id)}</code>.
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

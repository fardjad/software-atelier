import { ASSISTANT_ID, autoAgentFor } from "../../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";

/** Chooses the agent for a request. An empty value means Auto. */
export function AgentChoice({
  snapshot,
  value,
  onChange,
  auto: rule,
  compact = false,
}: {
  readonly snapshot: ClientSnapshot;
  readonly value: string;
  readonly onChange: (agentId: string) => void;
  /**
   * What Auto goes by. `last` is the agent that had the thread before. Leave it out if that is not
   * known here.
   */
  readonly auto?:
    | { readonly action: string; readonly last?: string }
    | { readonly capability: string | undefined };
  readonly compact?: boolean;
}) {
  const { agents } = snapshot;
  // The agents can be seen only in Self-Dev mode for now.
  if (!agents || !snapshot.selfDev) return null;
  const { catalog, running } = agents;
  const agentFor = (capability: string | undefined) => {
    const able = catalog.agents.filter(
      (a) => capability && a.capabilities.includes(capability),
    );
    return (able.find((a) => running.includes(a.id)) ?? able[0])?.id;
  };
  const auto =
    rule &&
    ("action" in rule
      ? rule.last && running.includes(rule.last)
        ? rule.last
        : autoAgentFor(catalog, rule.action)
      : agentFor(rule.capability));
  const nameOf = (id: string | undefined) =>
    catalog.agents.find((a) => a.id === id)?.name ?? "your own agent";
  const chosen = value || auto;
  const own = rule && !(chosen && running.includes(chosen));

  return (
    <label
      className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs"
      data-atelier-component="agent-choice"
      title={
        own
          ? "This built-in agent does not run now, so an agent that you run yourself gets this."
          : undefined
      }
    >
      <span className={compact ? "sr-only" : "at-text-support"}>Agent</span>
      <select
        className={`at-input min-w-0 px-1.5 ${compact ? "py-0.5 text-[11px]" : "py-1 text-xs"}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{rule ? `Auto (${nameOf(auto)})` : "Auto"}</option>
        {[...catalog.agents]
          .sort(
            (a, b) =>
              Number(b.id === ASSISTANT_ID) - Number(a.id === ASSISTANT_ID),
          )
          .map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
      </select>
    </label>
  );
}

/** The name of the built-in agent that had the last finished task of a source. */
export function handledBy(
  snapshot: ClientSnapshot | undefined,
  kind: string,
  id: string,
): string | undefined {
  const task = snapshot?.signals
    .filter((s) => s.initiativeId === snapshot.activeInitiativeId)
    .flatMap((s) => s.tasks ?? [])
    .filter((t) => t.source?.kind === kind && t.source.id === id)
    .filter((t) => t.agent && t.finishedAt)
    .sort((a, b) => (a.finishedAt ?? "").localeCompare(b.finishedAt ?? ""))
    .at(-1);
  return task?.agent && (agentNameOf(snapshot, task.agent) ?? task.agent);
}

export const agentNameOf = (
  snapshot: ClientSnapshot | undefined,
  id: string | undefined,
): string | undefined =>
  id && (snapshot?.agents?.catalog.agents.find((a) => a.id === id)?.name ?? id);

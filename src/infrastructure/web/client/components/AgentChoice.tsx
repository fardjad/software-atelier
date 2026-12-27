import { type ReactNode, useState } from "react";
import {
  ASSISTANT_ID,
  autoAgentFor,
  capabilitiesOf,
  type ExternalAgentStatus,
  isAble,
  isTaskClaimable,
  type Task,
} from "../../../../model/index.ts";
import {
  type ClientSnapshot,
  chooseTaskAgent,
  isStaticReadOnlyMode,
} from "../api.ts";

/**
 * What Auto goes by. `last` is the agent that had the thread before. `external` means that only an
 * agent of the user gets it.
 */
export type AutoRule =
  | { readonly action: string; readonly last?: string }
  | { readonly capability: string | undefined }
  | { readonly external: true };

export const STATUS_LABEL: Readonly<Record<ExternalAgentStatus, string>> = {
  listening: "listening",
  working: "working",
  away: "not there",
};

/** Whom Auto picks now, and what an external agent needs for this. */
function resolveAuto(
  { catalog, running, external }: NonNullable<ClientSnapshot["agents"]>,
  rule: AutoRule,
): { readonly name: string; readonly oneOf: readonly string[] | null } {
  const target =
    "action" in rule && rule.action === "self-dev-edit"
      ? "self-dev"
      : "workspace";
  const there = external.filter(
    (a) => a.status !== "away" && (!a.target || a.target === target),
  );
  let builtIn: string | undefined;
  let oneOf: readonly string[] | null = null;
  if ("action" in rule) {
    const { last } = rule;
    const lastExternal = there.find((a) => a.id === last);
    builtIn =
      last && running.includes(last)
        ? last
        : autoAgentFor(catalog, rule.action);
    oneOf = capabilitiesOf(catalog, builtIn);
    if (lastExternal) return { name: lastExternal.name, oneOf };
  } else if ("capability" in rule && rule.capability) {
    const { capability } = rule;
    const able = catalog.agents.filter((a) =>
      a.capabilities.includes(capability),
    );
    builtIn = (able.find((a) => running.includes(a.id)) ?? able[0])?.id;
    oneOf = [capability];
  }
  const name =
    builtIn && running.includes(builtIn)
      ? catalog.agents.find((a) => a.id === builtIn)?.name
      : there.find((a) => isAble(a, oneOf))?.name;
  return { name: name ?? "your own agent", oneOf };
}

/** Chooses the agent for a request. An empty value means Auto. */
export function AgentChoice({
  snapshot,
  value,
  onChange,
  auto: rule,
  compact = false,
  label = "Agent",
}: {
  readonly snapshot: ClientSnapshot;
  readonly value: string;
  readonly onChange: (agentId: string) => void;
  /** Leave it out if it is not known here. */
  readonly auto?: AutoRule;
  readonly compact?: boolean;
  readonly label?: string;
}) {
  const { agents } = snapshot;
  if (!agents || isStaticReadOnlyMode()) return null;
  const { catalog, running, external } = agents;
  const auto = rule && resolveAuto(agents, rule);
  const own = external.find((a) => a.id === value);
  const builtIn = catalog.agents.find((a) => a.id === value);
  const note = own
    ? own.status === "away"
      ? `${own.name} is not there. This waits until it listens.`
      : auto && !isAble(own, auto.oneOf)
        ? `${own.name} did not say that it can do this (${auto.oneOf?.join(" or ")}).`
        : null
    : builtIn && !running.includes(value)
      ? `The ${builtIn.name} does not run. This waits until it does.`
      : null;

  return (
    <label
      className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs"
      data-atelier-component="agent-choice"
    >
      <span className={compact ? "sr-only" : "at-text-support"}>{label}</span>
      <select
        className={`at-input min-w-0 max-w-52 px-1.5 ${compact ? "py-0.5 text-[11px]" : "py-1 text-xs"}`}
        value={value}
        title={note ?? "Who gets this"}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{auto ? `Auto (${auto.name})` : "Auto"}</option>
        <optgroup label="Built-in agents">
          {[...catalog.agents]
            .sort(
              (a, b) =>
                Number(b.id === ASSISTANT_ID) - Number(a.id === ASSISTANT_ID),
            )
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {running.includes(a.id) ? "" : " (does not run)"}
              </option>
            ))}
        </optgroup>
        {external.length > 0 && (
          <optgroup label="Your own agents">
            {external.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({STATUS_LABEL[a.status]}
                {a.target ? `, only ${a.target}` : ""})
              </option>
            ))}
          </optgroup>
        )}
        {value && !own && !builtIn && <option value={value}>{value}</option>}
      </select>
      {note && (
        <span
          className="text-[11px]"
          style={{ color: "var(--warn-text)" }}
          data-atelier-component="agent-choice-note"
        >
          {note}
        </span>
      )}
    </label>
  );
}

/** A small menu next to a button that sends work. The button spreads what it gets into its task. */
export function WithAgentChoice({
  snapshot,
  auto,
  children,
}: {
  readonly snapshot: ClientSnapshot | undefined;
  readonly auto: AutoRule;
  readonly children: (choice: { readonly agent?: string }) => ReactNode;
}) {
  const [agent, setAgent] = useState("");
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {snapshot && (
        <AgentChoice
          compact
          snapshot={snapshot}
          value={agent}
          onChange={setAgent}
          auto={auto}
        />
      )}
      {children(agent ? { agent } : {})}
    </span>
  );
}

/** Gives a task that nobody started yet to another agent. */
export function TaskAgentChoice({
  snapshot,
  task,
}: {
  readonly snapshot: ClientSnapshot;
  readonly task: Task;
}) {
  const [error, setError] = useState<string | null>(null);
  const signal = snapshot.signals.find((s) =>
    s.tasks?.some((t) => t.id === task.id),
  );
  const item = signal?.items[signal.tasks?.indexOf(task) ?? -1];
  if (!signal || !item || !isTaskClaimable(task, Date.now())) return null;
  return (
    <>
      <AgentChoice
        compact
        snapshot={snapshot}
        value={item.agent ?? ""}
        onChange={(agent) => {
          setError(null);
          chooseTaskAgent(signal.id, task.id, agent).catch((err) =>
            setError(err instanceof Error ? err.message : String(err)),
          );
        }}
      />
      {error && <span role="alert">{error}</span>}
    </>
  );
}

/** The name of the agent that had the last finished task of a source. */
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
  id &&
  (snapshot?.agents?.catalog.agents.find((a) => a.id === id)?.name ??
    snapshot?.agents?.external.find((a) => a.id === id)?.name ??
    id);

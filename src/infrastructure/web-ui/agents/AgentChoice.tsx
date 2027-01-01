import { type ReactNode, useState } from "react";
import {
  autoRoleFor,
  commandNameOf,
  type ExternalAgentState,
  type ExternalAgentStatus,
  findRoleId,
  isAble,
  isTaskClaimable,
  mayGetWork,
  type Sending,
  type Task,
} from "../../../model/index.ts";
import { mayDo } from "../access/may-do.ts";
import { type ClientSnapshot, chooseTaskAgent } from "../api.ts";
import { externalAgentLabel, isOwnAgent } from "./external-agent-names.ts";
import { groupRoles } from "./role-groups.ts";

/**
 * What Auto goes by. `last` is the agent that had the thread before. `external` means that only an
 * agent of the user gets it.
 */
export type AutoRule =
  | { readonly action: string; readonly last?: string }
  | { readonly role: string | undefined }
  | { readonly external: true };

export const STATUS_LABEL: Readonly<Record<ExternalAgentStatus, string>> = {
  listening: "listening",
  working: "working",
  away: "not there",
};

/** Whom Auto picks now, if somebody is there, and the role that this needs. */
function resolveAuto(
  { catalog, running, external }: NonNullable<ClientSnapshot["agents"]>,
  rule: AutoRule,
): { readonly name: string; readonly role: string | null } {
  const target =
    "action" in rule && rule.action === "self-dev-edit"
      ? "self-dev"
      : "workspace";
  const there = external.filter(
    (a) =>
      a.status !== "away" &&
      (!a.target || a.target === target) &&
      isOwnAgent(a),
  );
  let builtIn: string | undefined;
  let role: string | null = null;
  if ("action" in rule) {
    const { last } = rule;
    const lastExternal = there.find((a) => a.id === last);
    builtIn =
      last && running.includes(last) ? last : autoRoleFor(catalog, rule.action);
    role = builtIn;
    if (lastExternal) return { name: lastExternal.name, role };
  } else if ("role" in rule && rule.role) {
    role = builtIn = findRoleId(catalog.roles, rule.role) ?? rule.role;
  }
  const name =
    builtIn && running.includes(builtIn)
      ? catalog.roles.find((a) => a.id === builtIn)?.name
      : there.find((a) => isAble(a, role))?.name;
  return { name: name ?? "nobody is there", role };
}

/** Chooses the agent for a task. An empty value means Auto. */
export function AgentChoice({
  snapshot,
  value,
  onChange,
  auto: rule,
  compact = false,
  label = "Agent",
  sending,
}: {
  readonly snapshot: ClientSnapshot;
  readonly value: string;
  readonly onChange: (agent: string) => void;
  /** Leave it out if it is not known here. */
  readonly auto?: AutoRule;
  readonly compact?: boolean;
  readonly label?: string;
  /** Who sent this already. Without it, you send it now. */
  readonly sending?: Sending;
}) {
  const { agents } = snapshot;
  if (!agents || !mayDo("send-work")) return null;
  const { catalog, running, external } = agents;
  const auto = rule && resolveAuto(agents, rule);
  const chosen = external.find((a) => a.id === value);
  // The agent of somebody else gets your work only if they share it.
  const mayGet = (agent: ExternalAgentState) =>
    agent.shared ||
    (agent.owner && sending?.sender
      ? mayGetWork(agent, sending, { isChosen: true })
      : isOwnAgent(agent));
  const offered = external.filter((a) => mayGet(a) || a === chosen);
  const builtIn = catalog.roles.find((a) => a.id === value);
  const note = chosen
    ? !mayGet(chosen)
      ? `${externalAgentLabel(chosen)} is private, so it does not get this.`
      : chosen.status === "away"
        ? `${chosen.name} is not there. This waits until it listens.`
        : auto && !isAble(chosen, auto.role)
          ? `${chosen.name} does not have the role for this (${auto.role}).`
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
        {groupRoles(catalog.roles, snapshot).map(({ from, roles }) => (
          <optgroup key={from} label={`Roles of ${from}`}>
            {roles.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {running.includes(a.id) ? "" : " (does not run)"}{" "}
              </option>
            ))}{" "}
          </optgroup>
        ))}
        {offered.length > 0 && (
          <optgroup label="External agents">
            {offered.map((a) => (
              <option key={a.id} value={a.id}>
                {externalAgentLabel(a)}: {STATUS_LABEL[a.status]}
                {a.target ? `, only ${a.target}` : ""}
              </option>
            ))}
          </optgroup>
        )}
        {value && !chosen && !builtIn && (
          <option value={value}>{commandNameOf(value)}</option>
        )}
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
  readonly children: (choice: { readonly chosenAgent?: string }) => ReactNode;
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
      {children(agent ? { chosenAgent: agent } : {})}
    </span>
  );
}

/** Gives a task that nobody started yet to another agent. */
export function TaskAgentChoice({
  snapshot,
  task,
  label,
}: {
  readonly snapshot: ClientSnapshot;
  readonly task: Task;
  readonly label?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const signal = snapshot.signals.find((s) =>
    s.tasks.some((t) => t.id === task.id),
  );
  if (!signal || !isTaskClaimable(task, Date.now())) return null;
  return (
    <>
      <AgentChoice
        compact={!label}
        {...(label ? { label } : {})}
        snapshot={snapshot}
        value={task.chosenAgent ?? ""}
        sending={task}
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

/** The name of the agent that had the last finished task of an origin. */
export function handledBy(
  snapshot: ClientSnapshot | undefined,
  kind: string,
  id: string,
): string | undefined {
  const task = snapshot?.signals
    .flatMap((s) => s.tasks)
    .filter((t) => t.origin?.kind === kind && t.origin.id === id)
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
  (snapshot?.agents?.catalog.roles.find((a) => a.id === id)?.name ??
    externalNameOf(snapshot, id));

const externalNameOf = (snapshot: ClientSnapshot | undefined, id: string) => {
  const agent = snapshot?.agents?.external.find((a) => a.id === id);
  if (!agent) return commandNameOf(id);
  return isOwnAgent(agent) ? agent.name : externalAgentLabel(agent);
};

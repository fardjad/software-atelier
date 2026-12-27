import { Bot, ChevronDown, ChevronRight } from "lucide-react";
import type { AgentInfo, AgentsState } from "../../../agents/model.ts";
import type { PhaseViewTarget } from "../navigation.ts";
import type { AgentsViewTarget } from "./AgentsView.tsx";
import { agentName, StatusIcon, useAgents } from "./shared.tsx";

const ROOT = "grp-agents";
const ACTIVE = {
  backgroundColor: "var(--accent-subtle)",
  color: "var(--text-default)",
  boxShadow: "inset 2px 0 0 var(--accent-bg)",
};
const WARN = {
  backgroundColor: "var(--warn-subtle)",
  borderColor: "var(--warn-border)",
  color: "var(--warn-text)",
};

/** The sidebar entry, with each agent and its instances below it. */
export function AgentsNav({
  activeView,
  onSelect,
  collapsedNodes,
  onToggle,
}: {
  readonly activeView: PhaseViewTarget;
  readonly onSelect: (view: AgentsViewTarget) => void;
  readonly collapsedNodes: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
}) {
  const state = useAgents();
  const waiting = state.instances.filter((i) => i.status === "waiting").length;
  const open = !collapsedNodes.has(ROOT);
  const rootActive =
    activeView.kind === "agents" &&
    !activeView.instanceId &&
    !activeView.taskId;
  return (
    <div data-atelier-component="agents-nav">
      <div
        style={rootActive ? ACTIVE : undefined}
        className={`flex items-center gap-1.5 pl-2 text-xs transition ${
          rootActive
            ? "font-semibold"
            : "at-text-support font-medium hover:opacity-80"
        }`}
      >
        <Toggle
          open={open}
          label="Toggle agents"
          onClick={() => onToggle(ROOT)}
        />
        <button
          type="button"
          onClick={() => onSelect({ kind: "agents" })}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-1.5 py-1.5 pr-2 text-left"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Bot
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: "var(--accent-text)" }}
            />
            <span className="truncate">Agents</span>
          </span>
          <span
            className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]"
            style={waiting > 0 ? WARN : undefined}
          >
            {waiting === 0
              ? state.instances.length
              : waiting === 1
                ? "1 needs you"
                : `${waiting} need you`}
          </span>
        </button>
      </div>
      {open && (
        <div className="at-border-subtle ml-4 border-l pl-1">
          {state.agents
            .filter((a) => state.settings[a.id]?.active)
            .map((agent) => (
              <AgentNavGroup
                key={agent.id}
                state={state}
                agent={agent}
                activeView={activeView}
                onSelect={onSelect}
                open={!collapsedNodes.has(`agent-${agent.id}`)}
                onToggle={() => onToggle(`agent-${agent.id}`)}
              />
            ))}
        </div>
      )}
    </div>
  );
}

function AgentNavGroup({
  state,
  agent,
  activeView,
  onSelect,
  open,
  onToggle,
}: {
  readonly state: AgentsState;
  readonly agent: AgentInfo;
  readonly activeView: PhaseViewTarget;
  readonly onSelect: (view: AgentsViewTarget) => void;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const instances = state.instances.filter((i) => i.agentId === agent.id);
  const max = state.settings[agent.id]?.max ?? 0;
  const waiting = instances.some((i) => i.status === "waiting");
  // The instance that is open stays recognizable if its agent is folded.
  const selected =
    activeView.kind === "agents"
      ? instances.find((i) => i.id === activeView.instanceId)
      : undefined;
  const active = !open && selected !== undefined;
  return (
    <div data-atelier-component="agents-nav-group">
      <div
        style={active ? ACTIVE : undefined}
        className={`flex items-center gap-1 pl-1 text-xs transition ${
          active ? "font-semibold" : "at-text-support hover:opacity-80"
        }`}
      >
        <Toggle
          open={open}
          hidden={instances.length === 0}
          label={`Toggle ${agent.name}`}
          onClick={onToggle}
          small
        />
        <button
          type="button"
          onClick={() => onSelect({ kind: "agents" })}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-1 py-1 pr-2 text-left"
        >
          <span className="truncate">{agent.name}</span>
          <span
            className="at-text-muted shrink-0 font-mono text-[10px]"
            style={waiting ? { color: "var(--warn-text)" } : undefined}
            title={`${instances.length} of at most ${max} instances`}
          >
            {instances.length}/{max}
          </span>
        </button>
      </div>
      {open && instances.length > 0 && (
        <div className="at-border-subtle ml-3.5 border-l pl-1">
          {instances.map((i) => {
            const group = state.groups.find((g) => g.id === i.groupId);
            const on = i === selected;
            return (
              <button
                key={i.id}
                type="button"
                title={group ? `${i.id}: ${group.title}` : i.id}
                onClick={() => onSelect({ kind: "agents", instanceId: i.id })}
                style={on ? ACTIVE : undefined}
                className={`flex w-full cursor-pointer items-center gap-1.5 py-1 pr-2 pl-2 text-left text-[11px] transition ${
                  on ? "font-semibold" : "at-text-support hover:opacity-80"
                }`}
              >
                <StatusIcon
                  status={
                    i.status === "working" && !state.connected
                      ? "ready"
                      : i.status
                  }
                />
                <span className="truncate">{i.id}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Toggle({
  open,
  hidden = false,
  label,
  onClick,
  small = false,
}: {
  readonly open: boolean;
  readonly hidden?: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly small?: boolean;
}) {
  const size = small ? "h-3.5 w-3.5" : "h-4 w-4";
  if (hidden) return <span className={`inline-block shrink-0 ${size}`} />;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={label}
      className={`at-text-muted flex shrink-0 items-center justify-center hover:opacity-80 ${size}`}
    >
      {open ? (
        <ChevronDown className="h-3 w-3" />
      ) : (
        <ChevronRight className="h-3 w-3" />
      )}
    </button>
  );
}

/** Which agent gets a comment. Simulated, so the choice has no effect yet. */
export function AgentChoice({
  value,
  onChange,
  auto,
}: {
  readonly value: string;
  readonly onChange: (agentId: string) => void;
  readonly auto: string;
}) {
  const state = useAgents();
  return (
    <label
      className="flex min-w-0 items-center gap-1.5 text-xs"
      title="Simulated: the choice has no effect yet"
      data-atelier-component="agent-choice"
    >
      <span className="at-text-support">Agent</span>
      <select
        className="at-input min-w-0 px-1.5 py-1 text-xs"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="auto">Auto ({agentName(state, auto)})</option>
        {state.agents.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}

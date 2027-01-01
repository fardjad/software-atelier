import { Copy, Plus } from "lucide-react";
import { useState } from "react";
import type {
  AgentInstance,
  AgentsState,
  Role,
  TaskGroup,
} from "../../protocol/agents.ts";
import { accessOf, isOverDay } from "../../protocol/agents.ts";
import type { PhaseViewTarget } from "../../shared/navigation.ts";
import { AdminOnly } from "../access/AdminOnly.tsx";
import type { ClientSnapshot } from "../api.ts";
import { AgentConnections } from "./AgentConnections.tsx";
import { AgentCosts } from "./AgentCosts.tsx";
import { ExternalAgents } from "./ExternalAgents.tsx";
import { InstanceConsole, TaskRecord } from "./InstanceConsole.tsx";
import { ManageButtons } from "./ManageButtons.tsx";
import { RoleSettingsView } from "./RoleSettingsView.tsx";
import {
  agentName,
  currentAction,
  Elapsed,
  formatCost,
  StatusIcon,
  StatusLabel,
  useAgents,
  WARNING,
} from "./shared.tsx";
import { agentsSource } from "./source.ts";

export type AgentsViewTarget = Extract<
  PhaseViewTarget,
  { readonly kind: "agents" }
>;

interface AgentsViewProps {
  readonly view: AgentsViewTarget;
  readonly snapshot: ClientSnapshot;
  readonly onNavigate: (view: AgentsViewTarget) => void;
}

/** Agents work without the skills and MCP servers of the project until somebody trusts it. */
function TrustPrompt({ asks }: { readonly asks: boolean }) {
  const answer = (trusted: boolean) =>
    agentsSource.act({ type: "trust-project", trusted });
  return (
    <div
      role={asks ? "alert" : undefined}
      className="at-border flex flex-wrap items-center gap-x-4 gap-y-2 border px-3 py-2 text-sm"
      style={asks ? WARNING : undefined}
      data-atelier-component="agents-project-trust"
    >
      <p className="min-w-0 flex-1 basis-72">
        {asks
          ? "This project brings its own skills or MCP servers, which can run programs. Agents work without them until you trust the project."
          : "Agents work without the skills and MCP servers of this project, because you do not trust it."}
      </p>
      <AdminOnly className="flex gap-2">
        <button
          type="button"
          className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
          onClick={() => answer(true)}
        >
          Trust this project
        </button>
        {asks && (
          <button
            type="button"
            className="at-btn-secondary px-2.5 py-1 text-xs"
            onClick={() => answer(false)}
          >
            Work without them
          </button>
        )}
      </AdminOnly>
    </div>
  );
}

const SECTIONS = [
  { id: "instances", label: "Instances" },
  { id: "costs", label: "Costs" },
  { id: "connections", label: "Connections" },
  { id: "settings", label: "Settings" },
] as const;

export function AgentsView({ view, snapshot, onNavigate }: AgentsViewProps) {
  const state = useAgents();
  const section = view.section ?? "instances";
  if (state.roles.length === 0) {
    return (
      <p className="at-text-support text-sm" role="status">
        Loading the agents…
      </p>
    );
  }
  const blocked = state.roles.filter(
    (a) =>
      state.settings[a.id]?.active &&
      ["missing", "rejected"].includes(accessOf(state, a.id).status),
  );
  const openInstance = (instanceId: string) =>
    onNavigate({ kind: "agents", instanceId });
  // The console of a running task is live, and a finished task has a record.
  const openTask = (taskId: string) => {
    const live = state.instances.find((i) => i.groupId === taskId);
    onNavigate(
      live
        ? { kind: "agents", instanceId: live.id }
        : { kind: "agents", taskId },
    );
  };

  return (
    <div
      className="mx-auto max-w-5xl space-y-4"
      data-atelier-component="agents-view"
    >
      {isOverDay(state) && section !== "costs" && (
        <p
          role="alert"
          className="border px-3 py-2 text-sm"
          style={WARNING}
          data-atelier-component="agents-day-limit-reached"
        >
          The agents used what they may cost today, so no new task starts.{" "}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => onNavigate({ kind: "agents", section: "costs" })}
          >
            Open Costs
          </button>
        </p>
      )}
      {state.connected && blocked.length > 0 && section !== "connections" && (
        <p
          role="alert"
          className="border px-3 py-2 text-sm"
          style={{
            backgroundColor: "var(--danger-subtle)",
            borderColor: "var(--danger-border)",
            color: "var(--danger-text)",
          }}
          data-atelier-component="agents-access-problem"
        >
          {blocked.length === state.roles.length
            ? "The agents have"
            : `${blocked.map((a) => a.name).join(", ")} ${blocked.length === 1 ? "has" : "have"}`}{" "}
          no access to the models, so tasks wait.{" "}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() =>
              onNavigate({ kind: "agents", section: "connections" })
            }
          >
            Open Connections
          </button>
        </p>
      )}
      {state.outdated && (
        <p
          role="alert"
          className="border px-3 py-2 text-sm"
          style={WARNING}
          data-atelier-component="agents-restart-needed"
        >
          The code of Atelier changed. The controller and its instances still
          run the older code. Stop the controller with Ctrl+C in its terminal,
          and start it again.
        </p>
      )}
      {state.trust && state.trust !== "trusted" && (
        <TrustPrompt asks={state.trust === "asks"} />
      )}
      {view.instanceId ? (
        <InstanceConsole
          key={view.instanceId}
          state={state}
          instanceId={view.instanceId}
          onOpenInstance={openInstance}
          onOpenTask={openTask}
        />
      ) : view.taskId ? (
        <TaskRecord
          key={view.taskId}
          state={state}
          taskId={view.taskId}
          onOpenTask={openTask}
        />
      ) : view.roleId && !view.section ? (
        <AgentCover
          state={state}
          roleId={view.roleId}
          onOpenSettings={(roleId) =>
            onNavigate({ kind: "agents", section: "settings", roleId })
          }
          onOpenInstance={openInstance}
          onOpenTask={openTask}
        />
      ) : (
        <>
          <Header state={state} initiativeId={snapshot.initiative.id} />
          <nav
            aria-label="Agents"
            className="at-border flex gap-5 border-b"
            data-atelier-component="agents-sections"
          >
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-current={section === s.id ? "page" : undefined}
                onClick={() => onNavigate({ kind: "agents", section: s.id })}
                className={`-mb-px border-b-2 pb-2 text-sm ${
                  section === s.id
                    ? "font-semibold"
                    : "at-text-support border-transparent hover:underline"
                }`}
                style={
                  section === s.id
                    ? { borderColor: "var(--accent-bg)" }
                    : undefined
                }
              >
                {s.label}
              </button>
            ))}
          </nav>
          {section === "instances" && (
            <Instances
              snapshot={snapshot}
              state={state}
              onOpenSettings={(roleId) =>
                onNavigate({ kind: "agents", section: "settings", roleId })
              }
              onOpenInstance={openInstance}
              onOpenTask={openTask}
            />
          )}
          {section === "costs" && (
            <AgentCosts state={state} onOpenTask={openTask} />
          )}
          {section === "connections" && <AgentConnections state={state} />}
          {section === "settings" && (
            <RoleSettingsView
              state={state}
              snapshot={snapshot}
              roleId={view.roleId}
              onSelect={(roleId) =>
                onNavigate({ kind: "agents", section: "settings", roleId })
              }
              onOpenConnections={() =>
                onNavigate({ kind: "agents", section: "connections" })
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function Header({
  state,
  initiativeId,
}: {
  readonly state: AgentsState;
  readonly initiativeId: string;
}) {
  const working = state.instances.filter((i) => i.status === "working").length;
  const waiting = state.groups
    .filter((g) => g.status === "ready")
    .reduce((n, g) => n + g.tasks.length, 0);
  const command = `atelier controller --initiative ${initiativeId}`;
  const [copied, setCopied] = useState(false);
  return (
    <header data-atelier-component="agents-header">
      <h2 className="text-xl font-bold tracking-tight">Agents</h2>
      {state.connected ? (
        <p className="at-text-support mt-1 text-sm">
          {state.instances.length}{" "}
          {state.instances.length === 1 ? "instance" : "instances"}, {working}{" "}
          working, {waiting} {waiting === 1 ? "task" : "tasks"} in line,{" "}
          {formatCost(state.usage.total.cost)} so far
          <span className="ml-3">
            <ManageButtons state={state} target={{}} of="all instances" />
          </span>
        </p>
      ) : (
        <div className="at-surface mt-3 border p-4">
          <p className="text-sm font-semibold">No controller is running</p>
          <p className="at-text-support mt-1 text-sm">
            Agents work while a controller runs. Start it in a terminal, and
            press Ctrl+C there to stop it, or ask your coding agent to run this
            command. Until then, external agents get the tasks.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="at-subtle min-w-0 border px-2 py-1.5 font-mono text-xs break-all">
              {command}
            </code>
            <button
              type="button"
              className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold"
              onClick={() =>
                void navigator.clipboard
                  .writeText(command)
                  .then(() => setCopied(true))
              }
            >
              <Copy className="h-3 w-3" />
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
      )}
    </header>
  );
}

/** The tasks of this group are done, failed, or closed. */
const isOver = (g: TaskGroup) => g.endedAt !== undefined;

function Instances({
  state,
  snapshot,
  onOpenSettings,
  onOpenInstance,
  onOpenTask,
}: {
  readonly snapshot: ClientSnapshot;
  readonly state: AgentsState;
  readonly onOpenSettings: (roleId: string) => void;
  readonly onOpenInstance: (id: string) => void;
  readonly onOpenTask: (id: string) => void;
}) {
  const finished = state.groups
    .filter(isOver)
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  return (
    <div className="space-y-6">
      <div
        className="at-surface divide-y divide-[var(--border-default)] border"
        data-atelier-component="agents-instances"
      >
        {state.roles.map((agent) => (
          <AgentGroup
            key={agent.id}
            state={state}
            agent={agent}
            onOpenSettings={() => onOpenSettings(agent.id)}
            onOpenInstance={onOpenInstance}
          />
        ))}
      </div>
      <ExternalAgents snapshot={snapshot} />
      {finished.length > 0 && (
        <section data-atelier-component="agents-finished">
          <h3 className="mb-1.5 text-sm font-semibold">
            Finished tasks{" "}
            <span className="at-text-muted font-normal">
              {finished.reduce((n, g) => n + g.tasks.length, 0)}
            </span>
          </h3>
          <ul className="at-surface divide-y divide-[var(--border-subtle)] border">
            {finished.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => onOpenTask(t.id)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <StatusIcon status={t.status} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {t.title}{" "}
                    <span className="at-text-muted text-xs">
                      {agentName(state, t.roleId)}, {t.origin}
                    </span>
                  </span>
                  <StatusLabel status={t.status} />
                  <span className="at-text-muted w-24 shrink-0 text-right text-xs">
                    {formatCost(t.cost)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function AgentCover({
  state,
  roleId,
  onOpenSettings,
  onOpenInstance,
  onOpenTask,
}: {
  readonly state: AgentsState;
  readonly roleId: string;
  readonly onOpenSettings: (roleId: string) => void;
  readonly onOpenInstance: (id: string) => void;
  readonly onOpenTask: (id: string) => void;
}) {
  const agent = state.roles.find((a) => a.id === roleId);
  if (!agent) return <p role="status">Agent not found.</p>;
  const finished = state.groups
    .filter((group) => group.roleId === roleId && isOver(group))
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  return (
    <div className="space-y-4" data-atelier-component="agent-cover">
      <header>
        <h2 className="text-xl font-bold tracking-tight">{agent.name}</h2>
        <p className="at-text-support mt-1 text-sm">{agent.work}</p>
        <button
          type="button"
          onClick={() => onOpenSettings(roleId)}
          className="mt-2 text-sm font-semibold underline"
        >
          Open settings
        </button>
      </header>
      <div className="at-surface border">
        <AgentGroup
          state={state}
          agent={agent}
          onCover
          onOpenSettings={() => onOpenSettings(roleId)}
          onOpenInstance={onOpenInstance}
        />
      </div>
      {finished.length > 0 && (
        <section>
          <h3 className="mb-1.5 text-sm font-semibold">Finished tasks</h3>
          <ul className="at-surface divide-y divide-[var(--border-subtle)] border">
            {finished.map((task) => (
              <li key={task.id}>
                <button
                  type="button"
                  onClick={() => onOpenTask(task.id)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[var(--bg-subtle)]"
                >
                  <StatusIcon status={task.status} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {task.title}
                  </span>
                  <StatusLabel status={task.status} />
                  <span className="at-text-muted text-xs">
                    {formatCost(task.cost)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** One agent, with its instances and the tasks that wait for one. */
function AgentGroup({
  state,
  agent,
  onCover = false,
  onOpenSettings,
  onOpenInstance,
}: {
  readonly state: AgentsState;
  readonly agent: Role;
  /** The cover of an agent already shows its name and its work. */
  readonly onCover?: boolean;
  readonly onOpenSettings: () => void;
  readonly onOpenInstance: (id: string) => void;
}) {
  const settings = state.settings[agent.id];
  const instances = state.instances.filter((i) => i.roleId === agent.id);
  const queued = state.groups.filter(
    (t) => t.roleId === agent.id && t.status === "ready",
  );
  if (!settings) return null;
  const full = instances.length >= settings.max;
  const problem = state.problems[agent.id];
  return (
    <section data-atelier-component="agent-group">
      <header className="flex flex-wrap items-center gap-3 bg-[var(--bg-subtle)] px-3 py-2">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="text-sm font-semibold">
            {onCover ? "Instances" : agent.name}
          </h3>
          {!onCover && (
            <p className="at-text-support truncate text-xs">{agent.work}</p>
          )}
          {settings.active && problem && (
            <p
              className="text-xs"
              style={{ color: "var(--danger-text)" }}
              data-atelier-component="agent-problem"
            >
              {problem}.{" "}
              <button
                type="button"
                className="font-semibold underline"
                onClick={onOpenSettings}
              >
                Open its settings
              </button>
            </p>
          )}
        </div>
        <p className="at-text-support shrink-0 text-right text-xs tabular-nums">
          {settings.active ? (
            <>
              <span className="font-semibold">{instances.length} running</span>
              <br />
              min {settings.min}, max {settings.max}
            </>
          ) : (
            "Turned off"
          )}
        </p>
        <ManageButtons
          state={state}
          target={{ roleId: agent.id }}
          of={`all ${agent.name} instances`}
        />
        <button
          type="button"
          disabled={full || !settings.active || !state.connected}
          title={
            full
              ? "The maximum is running. You can change it in Settings."
              : `Start another ${agent.name} instance`
          }
          aria-label={`Start another ${agent.name} instance`}
          className="at-btn-secondary shrink-0 p-1.5 disabled:opacity-40"
          onClick={() => agentsSource.act({ type: "start", roleId: agent.id })}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </header>
      <ul className="divide-y divide-[var(--border-subtle)]">
        {instances.map((i) => (
          <li key={i.id}>
            <InstanceRow state={state} instance={i} onOpen={onOpenInstance} />
          </li>
        ))}
        {queued.map((t) => (
          <li
            key={t.id}
            className="flex items-center gap-3 px-3 py-2"
            data-atelier-component="agent-queued-task"
          >
            <StatusIcon status="ready" />
            <span className="at-text-muted w-28 shrink-0 text-xs">In line</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{t.title}</span>
              <span className="at-text-muted block truncate text-xs">
                {t.reason ??
                  (full
                    ? `All instances are in use, and the maximum is ${settings.max}`
                    : "Waits for an instance")}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function InstanceRow({
  state,
  instance,
  onOpen,
}: {
  readonly state: AgentsState;
  readonly instance: AgentInstance;
  readonly onOpen: (id: string) => void;
}) {
  const group = state.groups.find((g) => g.id === instance.groupId);
  return (
    <button
      type="button"
      onClick={() => onOpen(instance.id)}
      className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-[var(--bg-subtle)]"
      data-atelier-component="agent-instance-row"
    >
      <StatusIcon status={instance.status} />
      <span className="w-28 shrink-0 truncate font-mono text-xs font-semibold">
        {instance.id}
      </span>
      <span className="min-w-0 flex-1">
        {group && (
          <span className="block truncate text-sm">
            {group.title}
            {group.tasks.length > 1 && (
              <span className="at-text-muted text-xs">
                {" "}
                {group.tasks.filter((p) => p.status !== "open").length} of{" "}
                {group.tasks.length} tasks
              </span>
            )}
          </span>
        )}
        <span className="at-text-muted block truncate text-xs">
          {currentAction(instance)}
        </span>
      </span>
      {instance.status === "waiting" ? (
        <StatusLabel status="waiting" />
      ) : (
        group && (
          <span className="at-text-muted shrink-0 text-right text-xs">
            <Elapsed group={group} />
            <br />
            {formatCost(group.cost)}
          </span>
        )
      )}
    </button>
  );
}

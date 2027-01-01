import { Maximize2, Minimize2 } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import type { AgentsState, Entry, TaskGroup } from "../../protocol/agents.ts";
import { useIsAdmin } from "../access/session.ts";
import { readAgentRecord } from "../api.ts";
import { useDraft } from "../drafts.ts";
import { splitAtAddresses } from "./addresses.ts";
import { ManageButtons } from "./ManageButtons.tsx";
import {
  Elapsed,
  formatCost,
  formatTokens,
  StatusIcon,
  StatusLabel,
} from "./shared.tsx";
import { agentsSource } from "./source.ts";
import { TerminalScreen } from "./TerminalScreen.tsx";

type OpenTask = (taskId: string) => void;

/** The console of a running instance, which is the interface of the agent in a terminal. */
export function InstanceConsole({
  state,
  instanceId,
  onOpenInstance,
  onOpenTask,
}: {
  readonly state: AgentsState;
  readonly instanceId: string;
  readonly onOpenInstance: (id: string) => void;
  readonly onOpenTask: OpenTask;
}) {
  const isAdmin = useIsAdmin();
  const instance = state.instances.find((i) => i.id === instanceId);
  if (!instance) {
    return (
      <Gone state={state} instanceId={instanceId} onOpenTask={onOpenTask} />
    );
  }
  const group = state.groups.find((g) => g.id === instance.groupId);
  // The last request can have gone far over the limit.
  const more = Math.max(instance.atLimit ?? 0, group?.cost ?? 0) * 2;
  return (
    <ConsoleFrame
      name={instance.id}
      switcher={
        <select
          aria-label="Instance"
          className="at-input px-1.5 py-0.5 text-xs font-bold"
          value={instance.id}
          onChange={(e) => onOpenInstance(e.target.value)}
        >
          {state.instances.map((i) => (
            <option key={i.id} value={i.id}>
              {i.status === "waiting" ? `${i.id} (needs you)` : i.id}
            </option>
          ))}
        </select>
      }
      facts={
        <>
          <span className="inline-flex items-center gap-1.5">
            <StatusIcon status={instance.status} />
            <StatusLabel status={instance.status} />
          </span>
          {group && (
            <span className="min-w-0 truncate">
              {group.title}
              {group.tasks.length > 1 &&
                ` (${group.tasks.filter((t) => t.status !== "open").length} of ${group.tasks.length} tasks)`}
            </span>
          )}
          {group && (
            <span>
              <Elapsed group={group} />, {formatCost(group.cost)}
            </span>
          )}
        </>
      }
      actions={
        <>
          {isAdmin && instance.atLimit !== undefined && (
            <BarButton
              title="Lets this task cost more. The console lets you enter another amount."
              onClick={() =>
                agentsSource.act({
                  type: "raise-limit",
                  instanceId: instance.id,
                  limit: more,
                })
              }
            >
              Allow {formatCost(more)}
            </BarButton>
          )}
          {group && (
            <BarButton
              onClick={() =>
                agentsSource.act({ type: "interrupt", instanceId: instance.id })
              }
            >
              {group.tasks.length > 1 ? "Stop tasks" : "Stop task"}
            </BarButton>
          )}
          <BarButton
            title={
              group
                ? "Stops the task and ends this instance"
                : "Ends this instance"
            }
            onClick={() =>
              agentsSource.act({ type: "shut-down", instanceId: instance.id })
            }
          >
            Shut down
          </BarButton>
          <ManageButtons
            state={state}
            target={{ instanceId: instance.id }}
            of={instance.id}
          />
        </>
      }
    >
      <TerminalScreen key={instance.id} instanceId={instance.id} />
    </ConsoleFrame>
  );
}

/** Undefined while it loads, and null if there is none. */
function useRecord(
  taskId: string,
  status: string | undefined,
): readonly Entry[] | null | undefined {
  const [loaded, setLoaded] = useState<{
    readonly taskId: string;
    readonly entries: readonly Entry[] | null;
  }>();
  // A change of the status means that something was added.
  // biome-ignore lint/correctness/useExhaustiveDependencies: See above.
  useEffect(() => {
    let current = true;
    readAgentRecord(taskId)
      .catch(() => null)
      .then((entries) => {
        if (current) setLoaded({ taskId, entries });
      });
    return () => {
      current = false;
    };
  }, [taskId, status]);
  return loaded?.taskId === taskId ? loaded.entries : undefined;
}

/** What the console showed for a task that is over. */
export function TaskRecord({
  state,
  taskId,
  onOpenTask,
}: {
  readonly state: AgentsState;
  readonly taskId: string;
  readonly onOpenTask: OpenTask;
}) {
  const group = state.groups.find((g) => g.id === taskId);
  const entries = useRecord(taskId, group?.status);
  if (!group) {
    return (
      <p className="at-text-support text-sm" role="status">
        This task is not available anymore.
      </p>
    );
  }
  return (
    <ConsoleFrame
      name={group.title}
      facts={
        <>
          <span className="inline-flex items-center gap-1.5">
            <StatusIcon status={group.status} />
            <StatusLabel status={group.status} />
          </span>
          {group.instanceId && <span>Done by {group.instanceId}</span>}
          {group.startedAt && (
            <span>
              <Elapsed group={group} />, {formatCost(group.cost)}
            </span>
          )}
          <span>
            {formatTokens(group.tokens.input)} tokens in,{" "}
            {formatTokens(group.tokens.output)} out
          </span>
        </>
      }
    >
      <div
        role="log"
        aria-label={`Record of ${group.title}`}
        // The keyboard has to reach it to scroll.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: See above.
        tabIndex={0}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 break-words"
      >
        {entries === undefined ? (
          <p style={MUTED}>Loading…</p>
        ) : entries === null ? (
          <p style={MUTED}>There is no record of this task.</p>
        ) : (
          <Entries entries={entries} onOpenTask={onOpenTask} />
        )}
        {group.reason && <p style={MUTED}>{group.reason}</p>}
        <Checklist group={group} />
      </div>
    </ConsoleFrame>
  );
}

function Gone({
  state,
  instanceId,
  onOpenTask,
}: {
  readonly state: AgentsState;
  readonly instanceId: string;
  readonly onOpenTask: OpenTask;
}) {
  const tasks = state.groups.filter((t) => t.instanceId === instanceId);
  return (
    <div
      className="at-surface border p-4 text-sm"
      data-atelier-component="agent-instance-gone"
    >
      <p className="font-semibold">{instanceId} is not running anymore</p>
      <p className="at-text-support mt-1">
        {tasks.length > 0
          ? "These are the tasks it worked on:"
          : "It did not work on a task."}
      </p>
      <ul className="mt-2 space-y-1">
        {tasks.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className="underline"
              onClick={() => onOpenTask(t.id)}
            >
              {t.title}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MUTED: CSSProperties = { color: "var(--text-muted)" };
const SUPPORT: CSSProperties = { color: "var(--text-support)" };
const ACCENT: CSSProperties = { color: "var(--accent-text)" };

/** Always dark, like a terminal. The theme colors follow the color scheme. */
function ConsoleFrame({
  name,
  facts,
  actions,
  switcher,
  children,
}: {
  readonly name: string;
  readonly facts: ReactNode;
  readonly actions?: ReactNode;
  /** Replaces the name while the console covers the sidebar. */
  readonly switcher?: ReactNode;
  readonly children: ReactNode;
}) {
  // Kept outside of this component, so it stays maximized when you switch instances.
  const [maximized, setMaximized] = useDraft("agents:console-maximized", false);
  const Icon = maximized ? Minimize2 : Maximize2;
  return (
    <section
      aria-label={`Console of ${name}`}
      className={`flex flex-col font-mono text-[13px] leading-relaxed ${
        maximized
          ? "fixed inset-0 z-40"
          : "h-[calc(100dvh-13rem)] min-h-96 border"
      }`}
      style={{
        colorScheme: "dark",
        backgroundColor: "var(--bg-page)",
        borderColor: "var(--border-default)",
        color: "var(--text-default)",
      }}
      data-atelier-component="agent-console"
    >
      <header
        className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--bg-subtle)",
          borderColor: "var(--border-default)",
          ...SUPPORT,
        }}
      >
        <h2 className="font-bold" style={{ color: "var(--text-default)" }}>
          {maximized && switcher ? switcher : name}
        </h2>
        {facts}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {actions}
          <button
            type="button"
            className="at-btn-secondary p-1"
            aria-label={maximized ? "Restore" : "Maximize"}
            title={maximized ? "Restore" : "Fill the whole window"}
            onClick={() => setMaximized(!maximized)}
          >
            <Icon className="h-3 w-3" />
          </button>
        </div>
      </header>
      {children}
    </section>
  );
}

function BarButton({
  title,
  onClick,
  children,
}: {
  readonly title?: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="at-btn-secondary px-2 py-0.5 text-xs"
      onClick={onClick}
      {...(title ? { title } : {})}
    >
      {children}
    </button>
  );
}

function Entries({
  entries,
  onOpenTask,
}: {
  readonly entries: readonly Entry[];
  readonly onOpenTask: OpenTask;
}) {
  return entries.map((entry, i) => (
    <EntryLines
      // Entries are only added at the end, so the position identifies them.
      // biome-ignore lint/suspicious/noArrayIndexKey: See above.
      key={i}
      entry={entry}
      onOpenTask={onOpenTask}
    />
  ));
}

const RESULT = {
  done: { label: "Done", color: "var(--positive-text)" },
  failed: { label: "Not done", color: "var(--danger-text)" },
  closed: { label: "Stopped", color: "var(--warn-text)" },
} as const;

function EntryLines({
  entry,
  onOpenTask,
}: {
  readonly entry: Entry;
  readonly onOpenTask: OpenTask;
}) {
  switch (entry.kind) {
    case "note":
      return <p style={MUTED}>── {entry.text} ──</p>;
    case "task":
      return (
        <div>
          <p>
            <span className="font-bold" style={ACCENT}>
              Task: {entry.title}
            </span>{" "}
            <span style={MUTED}>({entry.origin})</span>
          </p>
          {entry.text !== entry.title && (
            <Indented>
              <Rich text={entry.text} />
            </Indented>
          )}
        </div>
      );
    case "text":
      return (
        <p className="whitespace-pre-wrap">
          <Rich text={entry.text} />
        </p>
      );
    case "tool":
      return (
        <div>
          <p>
            <span className="font-bold">{entry.name}</span>{" "}
            <span style={SUPPORT}>{entry.input}</span>
          </p>
          <Output text={entry.output} />
        </div>
      );
    case "helper":
      return (
        <div>
          <p>
            <span className="font-bold">{entry.name}</span>{" "}
            <span style={SUPPORT}>{entry.request}</span>
          </p>
          <Indented>
            {entry.answer ? (
              <Rich text={entry.answer} />
            ) : (
              "Waits for the answer…"
            )}
            <button
              type="button"
              className="block underline"
              style={ACCENT}
              onClick={() => onOpenTask(entry.groupId)}
            >
              See what it did
            </button>
          </Indented>
        </div>
      );
    case "user":
      return (
        <p
          className="px-2 py-1 whitespace-pre-wrap"
          style={{ backgroundColor: "var(--bg-hover)" }}
        >
          <span style={ACCENT}>&gt; </span>
          {entry.text}
        </p>
      );
    case "request":
      return (
        <div data-atelier-component="agent-request">
          <p className="font-bold" style={{ color: "var(--warn-text)" }}>
            {entry.text}
          </p>
          {entry.answer ? (
            <p>
              <span style={ACCENT}>&gt; </span>
              {entry.answer}
            </p>
          ) : (
            <ol>
              {entry.options.map((o, i) => (
                <li key={o}>
                  {i + 1}. {o}
                </li>
              ))}
            </ol>
          )}
        </div>
      );
    case "result":
      if (!entry.text) return null;
      return (
        <div>
          <p
            className="font-bold"
            style={{ color: RESULT[entry.status].color }}
          >
            {RESULT[entry.status].label}
          </p>
          <Indented>
            <Rich text={entry.text} />
            <Changed items={entry.changed ?? []} />
          </Indented>
        </div>
      );
  }
}

function Indented({ children }: { readonly children: ReactNode }) {
  return (
    <div
      className="ml-1 border-l pl-3 whitespace-pre-wrap"
      style={{ borderColor: "var(--border-default)", ...SUPPORT }}
    >
      {children}
    </div>
  );
}

const FOLDED_LINES = 6;

/** The output of a tool. Long output is folded, and changed lines have a color. */
function Output({ text }: { readonly text: string }) {
  const [open, setOpen] = useState(false);
  const lines = text.split("\n");
  const hidden = lines.length - FOLDED_LINES;
  const shown = open || hidden <= 1 ? lines : lines.slice(0, FOLDED_LINES);
  return (
    <Indented>
      {shown.map((line, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: The lines do not change.
          key={i}
          className="block min-h-[1em]"
          style={
            line.startsWith("+ ")
              ? { color: "var(--positive-text)" }
              : line.startsWith("- ")
                ? { color: "var(--danger-text)" }
                : undefined
          }
        >
          <Linked text={line} />
        </span>
      ))}
      {hidden > 1 && (
        <button
          type="button"
          aria-expanded={open}
          className="underline"
          style={ACCENT}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : `Show ${hidden} more lines`}
        </button>
      )}
    </Indented>
  );
}

function Changed({ items }: { readonly items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <span className="block" style={MUTED}>
      Changed: {items.join(", ")}
    </span>
  );
}

/** Text whose addresses can be opened. */
function Linked({ text }: { readonly text: string }) {
  return splitAtAddresses(text).map((part, i) => {
    const key = `${i}:${part}`;
    if (i % 2 === 0) return part;
    return (
      <a
        key={key}
        href={part}
        target="_blank"
        rel="noreferrer"
        className="underline"
        style={ACCENT}
      >
        {part}
      </a>
    );
  });
}

/** Shows `code`, **bold**, and links in a line of text. */
function Rich({ text }: { readonly text: string }) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, i) => {
    const key = `${i}:${part}`;
    if (part.startsWith("`") && part.length > 2) {
      return (
        <span key={key} style={ACCENT}>
          {part.slice(1, -1)}
        </span>
      );
    }
    if (part.startsWith("**") && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    return <Linked key={key} text={part} />;
  });
}

const CHECK = {
  open: "[ ]",
  waiting: "[?]",
  done: "[x]",
  failed: "[-]",
  closed: "[-]",
} as const;

/** The tasks of a group, if there are several. */
function Checklist({ group }: { readonly group: TaskGroup }) {
  if (group.tasks.length < 2) return null;
  return (
    <ul data-atelier-component="agent-task-checklist" style={SUPPORT}>
      {group.tasks.map((p) => (
        <li key={p.label}>
          <span style={MUTED}>{CHECK[p.status]}</span> {p.label}
          {p.status === "failed" && <span style={MUTED}> (left open)</span>}
        </li>
      ))}
    </ul>
  );
}

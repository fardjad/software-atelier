import { useEffect, useRef } from "react";
import type { AgentSettings, McpServer } from "../../../agents/model.ts";
import { BulkButtons } from "./BulkButtons.tsx";
import { McpStatus } from "./McpStatus.tsx";

type McpTools = AgentSettings["mcpTools"];

type Chosen = readonly string[] | undefined;

/** The tools of the server, and chosen ones that it does not offer here. */
const shownTools = (offered: Chosen, chosen: Chosen): readonly string[] => [
  ...new Set([...(offered ?? []), ...(chosen ?? [])]),
];

/** A server that is off gets all tools, and one with all tools is turned off. */
const inverted = (tools: readonly string[], chosen: Chosen): Chosen =>
  chosen === undefined
    ? []
    : chosen.length === 0
      ? undefined
      : tools.filter((t) => !chosen.includes(t));

/** Which MCP servers and tools one agent may use. The login is not part of this. */
export function McpToolsSetting({
  servers,
  value,
  onChange,
  onOpenConnections,
}: {
  readonly servers: readonly McpServer[];
  readonly value: McpTools;
  readonly onChange: (next: McpTools) => void;
  readonly onOpenConnections: () => void;
}) {
  // The settings are shared, so they can name servers that only others have.
  const missing = Object.keys(value).filter(
    (name) => !servers.some((s) => s.name === name),
  );
  const names = [...servers.map((s) => s.name), ...missing];
  const toolsOf = (name: string) =>
    shownTools(servers.find((s) => s.name === name)?.tools, value[name]);
  const set = (name: string, tools: readonly string[] | undefined) => {
    const { [name]: _old, ...rest } = value;
    onChange(tools ? { ...rest, [name]: tools } : rest);
  };
  return (
    <div className="py-3" data-atelier-component="agent-mcp-tools">
      <span className="block text-sm font-semibold">MCP servers and tools</span>
      <span className="at-text-support mt-0.5 block text-xs">
        An agent uses all tools of a server, also new ones, until you pick some.
        You sign in to the servers in{" "}
        <button type="button" className="underline" onClick={onOpenConnections}>
          Connections
        </button>
        , once for all agents.
      </span>
      <div className="mt-2 flex justify-end">
        <BulkButtons
          of="MCP servers"
          onAll={() => onChange({})}
          onNone={() =>
            onChange(Object.fromEntries(names.map((name) => [name, []])))
          }
          onInvert={() => {
            const next = names.map(
              (name) => [name, inverted(toolsOf(name), value[name])] as const,
            );
            onChange(
              Object.fromEntries(
                next.flatMap(([name, tools]) => (tools ? [[name, tools]] : [])),
              ),
            );
          }}
        />
      </div>
      <ul className="mt-2 divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)]">
        {servers.map((s) => (
          <ServerRow
            key={s.name}
            name={s.name}
            server={s}
            chosen={value[s.name]}
            onChange={(tools) => set(s.name, tools)}
          />
        ))}
        {missing.map((name) => (
          <ServerRow
            key={name}
            name={name}
            chosen={value[name]}
            onChange={(tools) => set(name, tools)}
          />
        ))}
      </ul>
    </div>
  );
}

function ServerRow({
  name,
  server,
  chosen,
  onChange,
}: {
  readonly name: string;
  /** Missing if this machine does not have the server. */
  readonly server?: McpServer;
  /** Undefined means all tools. */
  readonly chosen: readonly string[] | undefined;
  readonly onChange: (tools: readonly string[] | undefined) => void;
}) {
  const box = useRef<HTMLInputElement>(null);
  const offered = server?.tools ?? [];
  const tools = shownTools(offered, chosen);
  const some = chosen !== undefined && chosen.length > 0;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);
  const summary =
    chosen === undefined
      ? "All tools"
      : chosen.length === 0
        ? "Off"
        : offered.length > 0
          ? `${chosen.length} of ${tools.length} tools`
          : `${chosen.length} ${chosen.length === 1 ? "tool" : "tools"}`;
  return (
    <li className="px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex min-w-0 flex-1 items-center gap-2 font-semibold">
          <input
            ref={box}
            type="checkbox"
            className="h-4 w-4"
            aria-label={`Use ${name}`}
            checked={chosen === undefined}
            // Some tools become all tools, and all tools become none.
            onChange={() => onChange(chosen === undefined ? [] : undefined)}
          />
          {name}
        </label>
        {server ? (
          <McpStatus status={server.status} />
        ) : (
          <span className="at-text-muted text-xs">Not on this machine</span>
        )}
        <span className="at-text-support w-24 text-right text-xs">
          {summary}
        </span>
      </div>
      {tools.length > 0 ? (
        <details className="mt-1 pl-6 text-xs">
          <summary className="cursor-pointer">Choose tools</summary>
          <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="at-text-support">
              {some
                ? "New tools stay off. Choose All to include them."
                : chosen
                  ? "The server is off for this agent."
                  : "New tools are included."}
            </span>
            <BulkButtons
              of={`tools of ${name}`}
              onAll={() => onChange(undefined)}
              onNone={() => onChange([])}
              onInvert={() => onChange(inverted(tools, chosen))}
            />
          </div>
          <ul className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {tools.map((tool) => (
              <li key={tool}>
                <label className="flex items-center gap-2 font-mono">
                  <input
                    type="checkbox"
                    checked={chosen === undefined || chosen.includes(tool)}
                    onChange={(e) => {
                      const now = chosen ?? tools;
                      onChange(
                        e.target.checked
                          ? tools.filter((t) => t === tool || now.includes(t))
                          : now.filter((t) => t !== tool),
                      );
                    }}
                  />
                  {tool}
                  {server && offered.length > 0 && !offered.includes(tool) && (
                    <span className="at-text-muted font-sans">
                      Not offered now
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="at-text-muted pl-6 text-xs">
          You can choose tools after it was connected once.
        </p>
      )}
    </li>
  );
}

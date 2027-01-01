import type {
  AgentAction,
  AgentsState,
  McpServer,
} from "../../protocol/agents.ts";
import { AdminOnly } from "../access/AdminOnly.tsx";
import { LoadProblems } from "./LoadProblems.tsx";
import { McpStatus } from "./McpStatus.tsx";
import { ModelAccessSection } from "./ModelAccess.tsx";
import { agentsSource } from "./source.ts";

/** What the agents need to reach: models and MCP servers. */
export function AgentConnections({ state }: { readonly state: AgentsState }) {
  return (
    <div className="space-y-6" data-atelier-component="agents-connections">
      {state.connected ? (
        <ModelAccessSection state={state} />
      ) : (
        <section>
          <h3 className="text-sm font-semibold">Model access</h3>
          <p className="at-text-support text-xs">
            The controller holds the access to models. Start it to see or change
            the access.
          </p>
        </section>
      )}
      <section data-atelier-component="agents-mcp-servers">
        <h3 className="text-sm font-semibold">MCP servers</h3>
        <p className="at-text-support mb-2 text-xs">
          Found in your setup of Pi. You sign in once here, for all roles. The
          settings of each role say which servers and tools it uses.
        </p>
        {state.mcpServers.length === 0 && (
          <p className="at-text-muted text-xs">None were found.</p>
        )}
        <ul
          hidden={state.mcpServers.length === 0}
          className="at-surface divide-y divide-[var(--border-subtle)] border"
        >
          {state.mcpServers.map((s) => (
            <McpRow key={s.name} server={s} state={state} />
          ))}
        </ul>
      </section>
      <LoadProblems state={state} />
      <section>
        <h3 className="text-sm font-semibold">Skills</h3>
        <p className="at-text-support text-xs">
          Found on this machine:{" "}
          {state.skills.join(", ") || "none yet, an agent looks when it starts"}
          . Which role gets which skill is in the settings of each role. Reload
          the agents after you add or change one.
        </p>
      </section>
    </div>
  );
}

type McpAction = Extract<AgentAction, { readonly type: "mcp" }>["do"];

function McpRow({
  server,
  state,
}: {
  readonly server: McpServer;
  readonly state: AgentsState;
}) {
  const { name, status, login } = server;
  const users = state.roles.filter(
    (a) => state.settings[a.id]?.mcpTools[name]?.length !== 0,
  );
  const actions: readonly (readonly [McpAction, string])[] =
    status === "connecting" || status === "unknown"
      ? []
      : status === "signed-out"
        ? [["sign-in", server.signInPage ? "Start again" : "Sign in"]]
        : [
            ["reconnect", "Reconnect"],
            ...(login && status === "connected"
              ? [["sign-out", "Sign out"] as const]
              : []),
          ];
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
      <span className="min-w-0 flex-1 basis-56">
        <span className="block text-sm font-semibold">{name}</span>
        <span className="at-text-muted block truncate font-mono text-xs">
          {server.address}
        </span>
        <span className="at-text-support block text-xs">
          {users.length === state.roles.length
            ? "Used by all agents"
            : users.length === 0
              ? "No agent uses it"
              : `Used by ${users.map((a) => a.name).join(", ")}`}
        </span>
        {server.signInPage && (
          <a
            href={server.signInPage}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-semibold underline"
          >
            Open the page to sign in
          </a>
        )}
        {server.problem && (
          <span
            className="block text-xs"
            style={{ color: "var(--danger-text)" }}
          >
            {server.problem}
          </span>
        )}
      </span>
      <McpStatus status={status} />
      <AdminOnly className="flex gap-2">
        {actions.map(([action, label]) => (
          <button
            key={action}
            type="button"
            aria-label={`${label}: ${name}`}
            className="at-btn-secondary px-2 py-0.5 text-xs"
            onClick={() => agentsSource.act({ type: "mcp", name, do: action })}
          >
            {label}
          </button>
        ))}
      </AdminOnly>
    </li>
  );
}

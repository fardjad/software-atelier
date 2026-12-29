import type { McpServer } from "../../protocol/agents.ts";

const MCP_STATUS: Record<
  McpServer["status"],
  { readonly label: string; readonly color: string }
> = {
  connected: { label: "Connected", color: "var(--positive-text)" },
  connecting: { label: "Connecting…", color: "var(--text-muted)" },
  "signed-out": { label: "Signed out", color: "var(--warn-text)" },
  unknown: { label: "Not checked", color: "var(--text-muted)" },
  failed: { label: "Failed", color: "var(--danger-text)" },
};

export function McpStatus({
  status,
}: {
  readonly status: McpServer["status"];
}) {
  return (
    <span
      role="status"
      className="text-xs font-semibold"
      style={{ color: MCP_STATUS[status].color }}
    >
      {MCP_STATUS[status].label}
    </span>
  );
}

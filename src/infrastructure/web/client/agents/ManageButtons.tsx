import { RotateCcw, RotateCw } from "lucide-react";
import type { AgentsState, AgentTarget } from "../../../agents/model.ts";
import { agentsSource } from "./source.ts";

/** Reloads or restarts one instance, the instances of one agent, or all of them. */
export function ManageButtons({
  state,
  target,
  of,
}: {
  readonly state: AgentsState;
  readonly target: AgentTarget;
  /** What the buttons are for, such as "editor-1". */
  readonly of: string;
}) {
  const instances = state.instances.filter(
    (i) =>
      (target.instanceId === undefined || i.id === target.instanceId) &&
      (target.agentId === undefined || i.agentId === target.agentId),
  );
  const waiting = instances.filter((i) => i.next === "restart");
  const off = instances.length === 0 || !state.connected;
  const all = target.instanceId === undefined && target.agentId === undefined;
  const suffix = all ? " all" : "";
  const style =
    "at-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-xs disabled:opacity-40";
  return (
    <span
      className="inline-flex flex-wrap gap-2"
      data-atelier-component="agent-manage-buttons"
    >
      <button
        type="button"
        // Without instances, it still looks for new skills and MCP servers.
        disabled={all ? !state.connected : off}
        className={style}
        aria-label={`Reload ${of}`}
        title="Loads skills, MCP servers, and instructions again. The context stays. A working instance does this after its task."
        onClick={() => agentsSource.act({ type: "reload", target })}
      >
        <RotateCw className="h-3 w-3" />
        {instances.some((i) => i.next === "reload")
          ? "Reloads after the task"
          : `Reload${suffix}`}
      </button>
      {waiting.length > 0 ? (
        <button
          type="button"
          disabled={off}
          className={style}
          aria-label={`Restart ${of} now`}
          title="Stops the task that it waits for"
          onClick={() => {
            for (const { id } of waiting) {
              agentsSource.act({
                type: "restart",
                target: { instanceId: id },
                now: true,
              });
            }
          }}
        >
          <RotateCcw className="h-3 w-3" />
          Restarts after the task. Restart now
        </button>
      ) : (
        <button
          type="button"
          disabled={off}
          className={style}
          aria-label={`Restart ${of}`}
          title="Starts a new process with the current settings and an empty context. A working instance does this after its task."
          onClick={() =>
            agentsSource.act({ type: "restart", target, now: false })
          }
        >
          <RotateCcw className="h-3 w-3" />
          Restart{suffix}
        </button>
      )}
    </span>
  );
}

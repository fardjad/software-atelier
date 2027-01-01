import type { Task } from "../../../model/index.ts";
import { mayDo } from "../access/may-do.ts";
import { TaskAgentChoice } from "../agents/AgentChoice.tsx";
import type { ClientSnapshot } from "../api.ts";
import { InitiativeLink } from "../components/AtelierLink.tsx";

/** Explains a wait and offers the actions available in the workspace. */
export function TaskWaitNotice({
  snapshot,
  task,
  message,
  waitingForListener = false,
  readOnly = false,
}: {
  readonly snapshot: ClientSnapshot;
  readonly task?: Task | undefined;
  readonly message?: string | undefined;
  readonly waitingForListener?: boolean;
  readonly readOnly?: boolean;
}) {
  const reason = task && snapshot.taskHoldups?.[task.id];
  const missing = task && snapshot.taskMissingRoles?.[task.id];
  const role = missing
    ? (
        snapshot.agents?.catalog.roles.find(({ id }) => id === missing)?.name ??
        missing
      ).toLowerCase()
    : undefined;
  const text = role
    ? `This needs ${/^[aeiou]/.test(role) ? "an" : "a"} ${role}, and no agent with this role is there.`
    : (message ?? reason);
  const interactive = !readOnly && mayDo("send-work");

  if (!text && !(interactive && task)) return null;
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {text && <span>{text}</span>}
      {interactive && task && (
        <TaskAgentChoice
          snapshot={snapshot}
          task={task}
          {...(role ? { label: "Choose another agent" } : {})}
        />
      )}
      {interactive && (role || waitingForListener) && (
        <InitiativeLink path="/agents" className="font-semibold underline">
          Open Agents
        </InitiativeLink>
      )}
    </span>
  );
}

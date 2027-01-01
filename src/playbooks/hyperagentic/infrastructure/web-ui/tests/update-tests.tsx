import {
  type ClientSnapshot,
  InitiativeLink,
  mayDo,
  WithAgentChoice,
} from "../../../../../client.ts";
import {
  openTestsTask,
  UPDATE_TESTS_ACTION,
} from "../../../model/tests/index.ts";
import { runOperation } from "../shared/run-operation.ts";
import { ActionError, useAction } from "../shared/use-action.tsx";

/** Has an agent run the tests and save what it found out. */
export function UpdateTests({
  snapshot,
  label,
  onReload,
}: {
  readonly snapshot: ClientSnapshot;
  readonly label: string;
  readonly onReload: () => void;
}) {
  const { busy, error, run } = useAction(onReload);

  const task = openTestsTask(snapshot.signals.flatMap((s) => s.tasks));
  if (task) {
    return (
      <InitiativeLink
        path={`/agents/tasks/${encodeURIComponent(task.id)}`}
        className="text-xs font-semibold underline"
      >
        {task.status === "running"
          ? "An agent is updating the tests"
          : "Sent to an agent"}
      </InitiativeLink>
    );
  }
  if (!mayDo("send-work")) return null;

  const send = (agent: string | undefined) =>
    run(() => runOperation("request-tests-task", agent ? { agent } : {}));

  return (
    <div className="space-y-1">
      <WithAgentChoice
        snapshot={snapshot}
        auto={{ action: UPDATE_TESTS_ACTION }}
      >
        {({ chosenAgent }) => (
          <button
            type="button"
            disabled={busy}
            title="An agent runs all tests, and describes those that are new"
            onClick={() => void send(chosenAgent)}
            className="at-btn-primary px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
          >
            {label}
          </button>
        )}
      </WithAgentChoice>
      <ActionError error={error} />
    </div>
  );
}

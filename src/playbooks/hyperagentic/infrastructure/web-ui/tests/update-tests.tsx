import { useState } from "react";
import {
  type ClientSnapshot,
  contributorUrl,
  InitiativeLink,
  mayDo,
  WithAgentChoice,
} from "../../../../../client.ts";
import {
  openTestsTask,
  UPDATE_TESTS_ACTION,
} from "../../../model/tests/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const send = async (agent: string | undefined) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        contributorUrl(PLAYBOOK, "operations/request-tests-task"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(agent ? { agent } : {}),
        },
      );
      if (!res.ok) {
        const { error: reason } = (await res.json()) as { error?: string };
        throw new Error(reason ?? "The task could not be sent.");
      }
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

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
      {error && (
        <p
          role="alert"
          className="text-xs"
          style={{ color: "var(--danger-text)" }}
        >
          {error}
        </p>
      )}
    </div>
  );
}

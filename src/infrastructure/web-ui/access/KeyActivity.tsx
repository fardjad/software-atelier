import { useState } from "react";
import {
  ACCESS_PATH,
  type KeyActivityView,
  type KeyView,
} from "../../protocol/access.ts";
import { send } from "./session.ts";
import { useTask } from "./use-task.tsx";

/** What was done with one key. It loads when somebody opens it, because it can be long. */
export function KeyActivity({ item }: { readonly item: KeyView }) {
  const { problem, run } = useTask();
  const [activity, setActivity] = useState<KeyActivityView | null>(null);
  const load = () =>
    run(async () => {
      setActivity(
        await send<KeyActivityView>(
          "GET",
          `${ACCESS_PATH}/keys/${item.id}/activity`,
        ),
      );
    });
  return (
    <details
      className="w-full"
      data-atelier-component="key-activity"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary
        aria-label={`What was done with ${item.name}`}
        className="at-text-support cursor-pointer text-xs"
      >
        What was done with it
      </summary>
      {activity && <Entries {...activity} />}
      {problem}
    </details>
  );
}

function Entries({ entries, count }: KeyActivityView) {
  if (count === 0) {
    return (
      <p className="at-text-muted mt-1 text-xs">
        Nothing was changed with it on this machine.
      </p>
    );
  }
  return (
    <>
      <ol className="mt-1 max-h-72 space-y-1 overflow-y-auto text-xs">
        {entries.map(({ at, actor, action, initiative }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Two entries can be equal, and the list is only replaced as a whole.
          <li key={i} className="break-words">
            <time dateTime={at} className="at-text-muted">
              {new Date(at).toLocaleString()}
            </time>{" "}
            {actor?.kind === "agent" && `${actor.name}: `}
            {action}
            {initiative && (
              <span className="at-text-muted"> · {initiative}</span>
            )}
            {actor?.says && (
              <span className="at-text-muted">
                {" "}
                (says it is "{actor.says}", not checked)
              </span>
            )}
          </li>
        ))}
      </ol>
      {count > entries.length && (
        <p className="at-text-muted mt-1 text-xs">
          These are the last {entries.length} of {count}.
        </p>
      )}
    </>
  );
}

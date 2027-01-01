import { type ReactNode, useState } from "react";
import {
  type ClientSnapshot,
  ConfirmDialog,
  deleteRecord,
  ErrorText,
  InitiativeLink,
  mayDo,
} from "../../../../../client.ts";
import { recordAnchor, type Task } from "../../../../../model/index.ts";
import {
  hasPrompt,
  MEASURES,
  type MeasuredGoal,
  measureArtifact,
} from "../../../model/impact/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";
import { runOperation } from "../shared/run-operation.ts";
import { useAction } from "../shared/use-action.tsx";
import { useFocusBack } from "../shared/use-focus-back.ts";
import { MeasureFacts } from "./measure-facts.tsx";
import { MeasureForm } from "./measure-form.tsx";
import { ResultForm } from "./result-form.tsx";

const BUTTON =
  "at-btn-secondary px-2 py-0.5 text-xs font-semibold disabled:opacity-40";

export function MeasureCard({
  goal,
  task,
  snapshot,
  onReload,
}: {
  readonly goal: MeasuredGoal;
  /** The unfinished task that measures it. */
  readonly task: Task | undefined;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
}) {
  const [open, setOpen] = useState<"edit" | "result" | "delete" | null>(null);
  const { busy, error, run } = useAction(onReload);
  const buttonOf = useFocusBack(open);
  const close = () => setOpen(null);
  const { measure } = goal;
  const { id, name, page } = measure;
  const titleId = `${recordAnchor(id)}-name`;

  const box = (children: ReactNode) => (
    <article
      id={recordAnchor(id)}
      aria-labelledby={titleId}
      data-atelier-component="measure"
      data-atelier-artifact={measureArtifact(measure)}
      className="at-surface space-y-2.5 border p-4"
    >
      {children}
    </article>
  );

  if (open === "edit") {
    return box(
      <MeasureForm
        page={page}
        measure={measure}
        titleId={titleId}
        snapshot={snapshot}
        onSaved={onReload}
        onClose={close}
      />,
    );
  }
  return box(
    <>
      <MeasureFacts goal={goal} titleId={titleId} />
      <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
        {task ? (
          <InitiativeLink
            path={`/agents/tasks/${encodeURIComponent(task.id)}`}
            className="mr-1 text-xs font-semibold underline underline-offset-2"
          >
            {task.status === "running"
              ? "An agent is measuring this"
              : "Sent to an agent"}
          </InitiativeLink>
        ) : (
          hasPrompt(measure) &&
          mayDo("send-work") && (
            <button
              type="button"
              disabled={busy}
              aria-describedby={titleId}
              onClick={() =>
                void run(() =>
                  runOperation("update-impact", { page, measures: [id] }),
                )
              }
              className={BUTTON}
            >
              Update
            </button>
          )
        )}
        {mayDo("write") && open !== "result" && (
          <>
            <button
              ref={buttonOf("result")}
              type="button"
              aria-describedby={titleId}
              onClick={() => setOpen("result")}
              className={BUTTON}
            >
              Enter a result
            </button>
            <button
              ref={buttonOf("edit")}
              type="button"
              // A page with measures has a button with this text, too.
              aria-label={`Edit ${measure.name}`}
              onClick={() => setOpen("edit")}
              className={BUTTON}
            >
              Edit
            </button>
            <button
              type="button"
              aria-describedby={titleId}
              disabled={busy}
              onClick={() => setOpen("delete")}
              className={BUTTON}
            >
              Delete
            </button>
          </>
        )}
      </div>
      <ErrorText error={error} />
      {open === "result" && (
        <ResultForm measure={measure} onSaved={onReload} onClose={close} />
      )}
      <ConfirmDialog
        open={open === "delete"}
        title={`Delete "${name}"?`}
        description={
          measure.results.length > 0
            ? `Its results (${measure.results.length}) are deleted too.`
            : "It has no results yet."
        }
        onConfirm={() => {
          close();
          void run(() => deleteRecord(PLAYBOOK, MEASURES, id));
        }}
        onCancel={close}
      />
    </>,
  );
}

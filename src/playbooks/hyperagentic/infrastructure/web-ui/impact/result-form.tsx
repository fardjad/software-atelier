import { type FormEvent, useEffect, useRef } from "react";
import { useDraft } from "../../../../../client.ts";
import { goalText, type Measure } from "../../../model/impact/index.ts";
import { runOperation } from "../shared/run-operation.ts";
import { ActionError, useAction } from "../shared/use-action.tsx";
import { Choice, Field, FormButtons, INPUT } from "./fields.tsx";

const EMPTY: {
  readonly value: string;
  readonly met: "yes" | "no" | "";
  readonly evidence: string;
} = { value: "", met: "", evidence: "" };

/** Adds a result that somebody found without an agent. */
export function ResultForm({
  measure,
  onSaved,
  onClose,
}: {
  readonly measure: Measure;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const { id, name, goal } = measure;
  const [typed, setTyped] = useDraft(`result-${id}`, EMPTY);
  const { busy, error, run } = useAction(onSaved);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const set = (change: Partial<typeof EMPTY>) =>
    setTyped({ ...typed, ...change });

  const close = () => {
    setTyped(EMPTY);
    onClose();
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const isSaved = await run(() =>
      runOperation("record-result", {
        measure: id,
        evidence: typed.evidence,
        ...(goal.kind === "number"
          ? { value: Number(typed.value), unit: goal.unit }
          : { value: typed.value, met: typed.met === "yes" }),
      }),
    );
    if (isSaved) close();
  };

  return (
    <form
      aria-label={`New result of ${name}`}
      onSubmit={(e) => void save(e)}
      className="at-border-subtle space-y-3 border-t pt-3"
    >
      <Field
        label={
          goal.kind === "number" && goal.unit
            ? `Result in ${goal.unit}`
            : "Result"
        }
      >
        {(ids) => (
          <input
            {...ids}
            ref={first}
            required
            {...(goal.kind === "number"
              ? { type: "number", step: "any" }
              : { pattern: ".*\\S.*" })}
            value={typed.value}
            onChange={(e) => set({ value: e.target.value })}
            className={`${INPUT} ${goal.kind === "number" ? "max-w-48" : ""}`}
          />
        )}
      </Field>
      {goal.kind === "text" && (
        <Choice
          label={`Is the goal met? ${goalText(goal)}`}
          options={{ yes: "Yes", no: "No" }}
          value={typed.met}
          onChange={(met) => set({ met })}
        />
      )}
      <Field
        label="How you know it"
        hint="What you saw, and where. A link helps others to check it."
      >
        {(ids) => (
          <textarea
            {...ids}
            rows={2}
            value={typed.evidence}
            onChange={(e) => set({ evidence: e.target.value })}
            className={`${INPUT} resize-y`}
          />
        )}
      </Field>
      <ActionError error={error} />
      <FormButtons save="Save the result" busy={busy} onCancel={close} />
    </form>
  );
}

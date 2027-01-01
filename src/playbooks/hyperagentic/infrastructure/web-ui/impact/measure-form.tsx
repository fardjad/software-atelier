import { type FormEvent, useEffect, useRef } from "react";
import {
  AgentChoice,
  type ClientSnapshot,
  ErrorText,
  upsertRecord,
  useDraft,
} from "../../../../../client.ts";
import {
  type Goal,
  MEASURE_ACTION,
  MEASURES,
  type Measure,
} from "../../../model/impact/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";
import { useAction } from "../shared/use-action.tsx";
import { Choice, Field, FormButtons, INPUT } from "./fields.tsx";

/** What somebody typed. */
interface Typed {
  readonly name: string;
  readonly kind: Goal["kind"];
  readonly compare: "at-most" | "at-least";
  readonly value: string;
  readonly unit: string;
  readonly text: string;
  readonly prompt: string;
  readonly agent: string;
  readonly notBefore: string;
}

const typedFrom = (measure: Measure | undefined): Typed => {
  const goal = measure?.goal;
  const number = goal?.kind === "number" ? goal : undefined;
  return {
    name: measure?.name ?? "",
    kind: goal?.kind ?? "number",
    compare: number?.compare ?? "at-most",
    value: number ? String(number.value) : "",
    unit: number?.unit ?? "",
    text: goal?.kind === "text" ? goal.text : "",
    prompt: measure?.prompt ?? "",
    agent: measure?.agent ?? "",
    notBefore: measure?.notBefore ?? "",
  };
};

/** The saved parts of a measure. Its results stay as they are. */
const measureFrom = (page: string, typed: Typed) => {
  const { name, kind, compare, unit, text, prompt, agent, notBefore } = typed;
  return {
    ...{ page, name },
    goal:
      kind === "number"
        ? { kind, compare, value: Number(typed.value), unit }
        : { kind, text },
    ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
    ...(agent ? { agent } : {}),
    ...(notBefore ? { notBefore } : {}),
  };
};

/** Changes a measure, or adds one to a page. */
export function MeasureForm({
  page,
  measure,
  titleId = "new-measure",
  snapshot,
  onSaved,
  onClose,
}: {
  readonly page: string;
  readonly measure?: Measure;
  readonly titleId?: string;
  readonly snapshot: ClientSnapshot;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useDraft<Partial<Typed> | null>(
    `measure-${measure?.id ?? `new-${page}`}`,
    null,
  );
  // Only what somebody typed is a draft. The rest is as it is now, also if an agent changed it.
  const typed = { ...typedFrom(measure), ...draft };
  const set = (change: Partial<Typed>) => setDraft({ ...draft, ...change });
  const { busy, error, run } = useAction(onSaved);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const close = () => {
    setDraft(null);
    onClose();
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const isSaved = await run(() =>
      upsertRecord(PLAYBOOK, MEASURES, measureFrom(page, typed), measure?.id),
    );
    if (isSaved) close();
  };

  return (
    <form
      aria-labelledby={titleId}
      onSubmit={(e) => void save(e)}
      className="space-y-3"
    >
      <h3 id={titleId} className="text-sm font-semibold">
        {measure ? `Edit "${measure.name}"` : "New measure"}
      </h3>
      <Field label="Name" hint="What gets better, such as: Size of an update">
        {(ids) => (
          <input
            {...ids}
            ref={first}
            required
            pattern=".*\S.*"
            value={typed.name}
            onChange={(e) => set({ name: e.target.value })}
            className={INPUT}
          />
        )}
      </Field>
      <Choice
        label="The goal is"
        options={{ number: "A number", text: "A text" }}
        value={typed.kind}
        onChange={(kind) => set({ kind })}
      />
      {typed.kind === "number" ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Limit">
            {(ids) => (
              <select
                {...ids}
                value={typed.compare}
                onChange={(e) =>
                  set({ compare: e.target.value as Typed["compare"] })
                }
                className={INPUT}
              >
                <option value="at-most">At most</option>
                <option value="at-least">At least</option>
              </select>
            )}
          </Field>
          <Field label="Number">
            {(ids) => (
              <input
                {...ids}
                type="number"
                step="any"
                required
                value={typed.value}
                onChange={(e) => set({ value: e.target.value })}
                className={INPUT}
              />
            )}
          </Field>
          <Field label="Unit (optional)">
            {(ids) => (
              <input
                {...ids}
                value={typed.unit}
                placeholder="KB, a week, %"
                onChange={(e) => set({ unit: e.target.value })}
                className={INPUT}
              />
            )}
          </Field>
        </div>
      ) : (
        <Field label="Goal" hint="Something that is true or not">
          {(ids) => (
            <input
              {...ids}
              required
              pattern=".*\S.*"
              value={typed.text}
              onChange={(e) => set({ text: e.target.value })}
              className={INPUT}
            />
          )}
        </Field>
      )}
      <Field
        label="How an agent finds it (optional)"
        hint="Say which tools or commands to use, and what to report. Without it, somebody has to enter the results."
      >
        {(ids) => (
          <textarea
            {...ids}
            rows={4}
            value={typed.prompt}
            onChange={(e) => set({ prompt: e.target.value })}
            className={`${INPUT} resize-y`}
          />
        )}
      </Field>
      {typed.prompt.trim() && (
        <AgentChoice
          snapshot={snapshot}
          value={typed.agent}
          onChange={(agent) => set({ agent })}
          auto={{ action: MEASURE_ACTION }}
        />
      )}
      <Field
        label="Not before (optional)"
        hint="For what needs time. Earlier results do not count, and no update starts by itself."
      >
        {(ids) => (
          <input
            {...ids}
            type="date"
            value={typed.notBefore}
            onChange={(e) => set({ notBefore: e.target.value })}
            className={`${INPUT} max-w-48`}
          />
        )}
      </Field>
      <ErrorText error={error} />
      <FormButtons
        save={measure ? "Save the measure" : "Add the measure"}
        busy={busy}
        onCancel={close}
      />
    </form>
  );
}

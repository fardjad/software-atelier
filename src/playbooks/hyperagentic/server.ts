import type { Context } from "hono";
import type { Atelier } from "../../application/index.ts";
import type { PlaybookServerContext } from "../../index.ts";
import {
  awaitedRecords,
  type NewTask,
  type Signal,
  waitingFor,
} from "../../model/index.ts";
import { DECISION_RULE } from "./chain-rules.ts";
import {
  CHAIN_GAP_ORIGIN,
  gapOriginId,
  gapPhase,
  gapTask,
} from "./chain-tasks.ts";
import { chainsOf } from "./chains.ts";
import { pagesWithEarlierVersion } from "./decision-tasks.ts";
import { openQuestions, PLAN } from "./grilling-state.ts";
import { withoutArchivedSteps } from "./needed-steps.ts";
import { isReview } from "./plan-review.ts";
import {
  dependenciesOf,
  leftBehind,
  openAgain,
  PLAN_STEP_ORIGIN,
  stepTask,
} from "./plan-step-tasks.ts";
import { withAnswer } from "./questions.ts";
import { registerMeasureRoutes } from "./record-measures.ts";
import type {
  Decision,
  ExecutablePlan,
  Grilling,
  PlanStepStatus,
  Question,
} from "./schemas.ts";

/**
 * Embedded Hyperagentic Playbook server routes.
 * Core mounts these below `/api/initiatives/<initiative>/playbooks/hyperagentic/`
 * and passes the Atelier interface, never its own app or paths in the workspace.
 */
export function registerHyperagenticServerRoutes(
  ctx: PlaybookServerContext,
): void {
  const { router, atelier } = ctx;
  registerMeasureRoutes(ctx);

  // Answer a question and optionally emit an answer-question signal
  router.post("/questions/:id/answer", async (c) => {
    return atelier.runExclusive(async () => {
      const id = c.req.param("id");
      const body = (await c.req.json()) as {
        selectedOptionIds?: readonly string[];
        freeText?: string;
        emitSignal?: boolean;
        agent?: string;
      };
      const existing = await atelier.getRecord("questions", id);
      if (!existing)
        return c.json({ error: `Question "${id}" not found` }, 404);
      const q = existing.data as unknown as Question;
      const updated = await atelier.upsertRecord(
        "questions",
        withAnswer(q, body.selectedOptionIds ?? [], body.freeText ?? ""),
        id,
      );
      // A grilling goes on with all answers of a round, and not with each one.
      const { records } = await atelier.getSnapshot();
      const grilling = (records.grillings ?? [])
        .map((r) => r.data as unknown as Grilling)
        .find(
          (g) =>
            g.status === "running" && g.rounds.at(-1)?.questions.includes(id),
        );
      if (grilling) {
        if (openQuestions(grilling, records).length === 0) {
          await atelier.runOperation("continue-grilling", {
            page: grilling.page,
          });
        }
        return c.json(updated);
      }
      // Work that waits for this question gets the answer with its own task.
      if (
        body.emitSignal !== false &&
        !(await atelier.isAwaited("questions", id))
      ) {
        await atelier.emitSignal({
          signalTarget: "workspace",
          tasks: [
            {
              action: "answer-question",
              phase: q.phase,
              target: { kind: "question", id, label: q.title },
              announces: { collection: "questions", id },
              // An agent that the user runs knows why it asked. A built-in one would start over.
              ...(q.askedIn === "cli" ? { forExternalAgent: true } : {}),
              ...(body.agent ? { chosenAgent: body.agent } : {}),
              // Only recording a choice is simple. Own words can need more thought.
              ...(body.selectedOptionIds?.length && !body.freeText?.trim()
                ? { autoRule: "record-choice" }
                : {}),
              message: [
                [
                  ...(body.selectedOptionIds?.length
                    ? [`Selected: ${body.selectedOptionIds.join(", ")}`]
                    : []),
                  ...(body.freeText?.trim() ? [body.freeText.trim()] : []),
                ].join(" — ") || "Answered",
                `If you record this as a decision, link to the question in \`approval\`. ${DECISION_RULE}`,
              ].join("\n\n"),
              metadata: {
                selectedOptionIds: body.selectedOptionIds ?? [],
                freeText: body.freeText ?? "",
              },
            },
          ],
        });
      }
      return c.json(updated);
    });
  });

  const run = async (c: Context, name: string, input: unknown) => {
    try {
      const { conflicts } = await atelier.runOperation(name, input);
      const [first] = conflicts;
      return first
        ? c.json({ error: first.reason }, 409)
        : c.json({ ok: true }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  };
  router.post("/grillings", async (c) =>
    run(c, "start-grilling", await c.req.json()),
  );
  router.post("/grillings/:page/stop", (c) =>
    run(c, "stop-grilling", { page: c.req.param("page") }),
  );

  // Accept a decision with the button in the browser
  router.post("/decisions/:id/accept", async (c) => {
    const id = c.req.param("id");
    const { revision, apply, agent, expectedPages } = (await c.req.json()) as {
      revision?: string;
      apply?: boolean;
      agent?: string;
      expectedPages?: readonly string[];
    };
    if (!revision) {
      return c.json({ error: "Say which revision you accept" }, 400);
    }
    const decision = await atelier.getRecord("decisions", id);
    if (!decision) return c.json({ error: `Decision "${id}" not found` }, 404);
    return atelier.runExclusive(async () => {
      if (!apply && expectedPages !== undefined) {
        const snap = await atelier.getSnapshot();
        const current = pagesWithEarlierVersion(id, {
          tasks: snap.signals.flatMap((s) => s.tasks),
          pages: snap.pages,
          drift: snap.drift,
        });
        const same =
          current.length === expectedPages.length &&
          current.every((slug) => expectedPages.includes(slug));
        if (!same) {
          return c.json(
            {
              error:
                "The pages that would be corrected changed. Check the updated list before you accept.",
            },
            409,
          );
        }
      }
      const saved = await atelier.upsertRecord(
        "decisions",
        { ...decision.data, status: "accepted", approval: { kind: "button" } },
        id,
        { ifRevision: revision },
      );
      // Accept alone only corrects pages that already have an earlier version.
      await atelier.runOperation("request-decision-task", {
        decision: id,
        earlierOnly: !apply,
        ...(agent ? { agent } : {}),
      });
      return c.json(saved);
    });
  });

  // Send the correction that nobody sent for an accepted decision
  router.post("/decisions/:id/correct", async (c) => {
    const { agent } = (await c.req.json()) as { agent?: string };
    return run(c, "request-decision-task", {
      decision: c.req.param("id"),
      earlierOnly: true,
      ...(agent ? { agent } : {}),
    });
  });

  // Confirm that a decision that is already accepted is right
  router.post("/decisions/:id/confirm", async (c) => {
    const id = c.req.param("id");
    const { revision } = (await c.req.json()) as { revision?: string };
    if (!revision) {
      return c.json({ error: "Say which revision you confirm" }, 400);
    }
    const decision = await atelier.getRecord("decisions", id);
    if (!decision) return c.json({ error: `Decision "${id}" not found` }, 404);
    const { status, approval, noWorkApproval, replacement } =
      decision.data as unknown as Decision;
    if (status === "proposed") {
      return c.json({ error: "Accept this decision first" }, 409);
    }
    const confirmedAt = new Date().toISOString();
    const confirmed =
      status === "replaced" && replacement
        ? {
            replacement: {
              ...replacement,
              approval: { ...replacement.approval, confirmedAt },
            },
          }
        : {
            approval: { kind: "button", ...approval, confirmedAt },
            ...(noWorkApproval
              ? { noWorkApproval: { ...noWorkApproval, confirmedAt } }
              : {}),
          };
    return c.json(
      await atelier.upsertRecord(
        "decisions",
        { ...decision.data, ...confirmed },
        id,
        { ifRevision: revision },
      ),
    );
  });

  // Update a single Executable Plan step status
  router.patch("/plan/steps/:stepId", async (c) => {
    return atelier.runExclusive(async () => {
      const stepId = c.req.param("stepId");
      const body = (await c.req.json()) as {
        status: PlanStepStatus;
        note?: string;
      };
      const rec = await atelier.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const now = new Date().toISOString();
      const nextSteps = plan.steps.map(({ waitsFor, alsoWaitsFor, ...s }) =>
        s.id === stepId
          ? {
              ...s,
              status: body.status,
              ...(body.note !== undefined ? { note: body.note } : {}),
              ...(body.status === "done" ? { completedAt: now } : {}),
            }
          : { ...s, ...waitingFor(awaitedRecords({ waitsFor, alsoWaitsFor })) },
      );
      const saved = await atelier.upsertRecord(
        "plan",
        {
          ...(plan as unknown as Record<string, unknown>),
          steps: nextSteps,
          updatedAt: now,
        },
        "default",
      );
      return c.json(saved);
    });
  });

  // Send the task that closes the first gap of a chain
  router.post("/chains/:problem/close-gap", async (c) => {
    const { gap, chosenAgent } = (await c.req.json()) as {
      /** The gap that the user saw. */
      gap?: string;
      chosenAgent?: string;
    };
    return atelier.runExclusive(async () => {
      const snap = await atelier.getSnapshot();
      const chains = chainsOf(snap);
      const chain = chains.find(
        (x) => x.problem.slug === c.req.param("problem"),
      );
      if (!chain) return c.json({ error: "There is no such problem" }, 404);
      const task = gapTask(chain, chains, snap.pages, chosenAgent);
      if (!task || chain.gap?.kind !== gap) {
        return c.json({ error: "The chain changed. Look at it again." }, 409);
      }
      const busy = await atelier.listUnfinishedOrigins(CHAIN_GAP_ORIGIN);
      if (busy.includes(gapOriginId(chain))) return c.json({ sent: false });
      // The sidebar would not show a page in a phase that is turned off.
      const { enabledPhases } = snap.initiative;
      const phase = gapPhase(chain);
      if (!enabledPhases.includes(phase)) {
        await atelier.updateInitiative({
          enabledPhases: [...enabledPhases, phase],
        });
      }
      await atelier.emitSignal({ signalTarget: "workspace", tasks: [task] });
      return c.json({ sent: true }, 201);
    });
  });

  // Archive completed plan steps into plan.archivedSteps
  router.post("/plan/archive-done", async (c) => {
    return atelier.runExclusive(async () => {
      const rec = await atelier.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const now = new Date().toISOString();
      const done = plan.steps.filter((s) => (s.status ?? "pending") === "done");
      const remaining = plan.steps.filter(
        (s) => (s.status ?? "pending") !== "done",
      );
      const archivedSteps = [
        ...(plan.archivedSteps ?? []),
        ...done.map((s) => ({ ...s, completedAt: s.completedAt ?? now })),
      ];
      const saved = await atelier.upsertRecord(
        "plan",
        {
          ...(plan as unknown as Record<string, unknown>),
          steps: remaining,
          archivedSteps,
          updatedAt: now,
        },
        "default",
      );
      return c.json({ archivedCount: done.length, plan: saved });
    });
  });

  // Delete the archived steps that no page needs
  router.delete("/plan/archived", async (c) => {
    return atelier.runExclusive(async () => {
      const rec = await atelier.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const { pages, iterations } = await atelier.getSnapshot();
      const next = withoutArchivedSteps(plan, pages, iterations);
      const saved = await atelier.upsertRecord(
        "plan",
        { ...next, updatedAt: new Date().toISOString() },
        "default",
      );
      const kept = next.archivedSteps?.length ?? 0;
      return c.json({ ok: true, kept, plan: saved });
    });
  });

  // Send one task for each actionable (pending / in-progress) plan step
  router.post("/plan/execute", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      stepIds?: readonly string[];
      /** The agents that the user chose, by step. The plan does not keep them. */
      agents?: Readonly<Record<string, string>>;
      /** How often the findings of each review go back by themselves. */
      maxRounds?: number;
    };
    const { maxRounds = 0 } = body;
    if (!Number.isInteger(maxRounds) || maxRounds < 0) {
      return c.json({ error: "The number of rounds has to be 0 or more" }, 400);
    }
    return atelier.runExclusive(async () => {
      const rec = await atelier.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const whole = `exe-${crypto.randomUUID().slice(0, 8)}`;
      const sent = await sendSteps(atelier, plan, {
        ...(body.stepIds ? { stepIds: body.stepIds } : {}),
        agents: body.agents ?? {},
        // A step that is tried again still belongs to its execution. Any other is on its own.
        executionOf: async (id) =>
          body.stepIds
            ? atelier.findOpenSeries({ kind: PLAN_STEP_ORIGIN, id })
            : whole,
        maxRounds,
      });
      return "error" in sent ? c.json(sent, 400) : c.json(sent, 201);
    });
  });

  // Open the steps that a review is about again, and send them, the review, and what comes after
  router.post("/plan/steps/:id/send-back", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      agents?: Readonly<Record<string, string>>;
    };
    return atelier.runExclusive(async () => {
      const rec = await atelier.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Plan saved" }, 404);
      const before = rec.data as unknown as ExecutablePlan;
      const busy = await atelier.listUnfinishedOrigins(PLAN_STEP_ORIGIN);
      if (busy.includes(id)) {
        return c.json({ error: "An agent already has this step." }, 409);
      }
      const opened = openAgain(before, id);
      if (!opened) {
        return c.json(
          { error: "This step has no findings to send back." },
          400,
        );
      }
      const { plan, about } = opened;
      const execution = await atelier.findOpenSeries({
        kind: PLAN_STEP_ORIGIN,
        id,
      });
      const isBusy = (step: string) => busy.includes(step);
      const sent = await sendSteps(atelier, plan, {
        stepIds: [...about, id, ...leftBehind(plan, id, isBusy)],
        agents: body.agents ?? {},
        executionOf: async () => execution,
        changed: true,
      });
      return "error" in sent ? c.json(sent, 400) : c.json(sent, 201);
    });
  });
}

interface MissingStep {
  readonly stepId: string;
  readonly title: string;
  readonly needs: string;
}

/** Creates a task for each of these steps, or for all that are open, unless it has one. */
async function sendSteps(
  atelier: Pick<
    Atelier,
    | "emitSignal"
    | "findOpenSeries"
    | "getSnapshot"
    | "listUnfinishedOrigins"
    | "upsertRecord"
  >,
  plan: ExecutablePlan,
  options: {
    readonly stepIds?: readonly string[];
    readonly agents: Readonly<Record<string, string>>;
    readonly executionOf: (id: string) => Promise<string | undefined>;
    /** For reviews that are not tried again. Those keep their limit and their rounds. */
    readonly maxRounds?: number;
    /** Whether the plan was changed and has to be saved. */
    readonly changed?: boolean;
  },
): Promise<
  | { readonly error: string; readonly missing: readonly MissingStep[] }
  | { readonly signal: Signal; readonly missing: readonly MissingStep[] }
> {
  const { agents } = options;
  const selected = options.stepIds ? new Set(options.stepIds) : null;
  const busy = new Set(await atelier.listUnfinishedOrigins(PLAN_STEP_ORIGIN));
  let steps = plan.steps.filter(({ id, status = "pending" }) => {
    if (busy.has(id) || status === "done" || status === "on-hold") {
      return false;
    }
    // A step that failed, or lost its task while it waited, runs only if the user asks for it.
    return selected
      ? selected.has(id)
      : status === "pending" || status === "in-progress";
  });
  // A step whose dependency nobody is going to do could never start.
  const missing: MissingStep[] = [];
  for (let found = true; found; ) {
    const sent = new Set(steps.map((s) => s.id));
    const kept = steps.filter((step) => {
      const first = dependenciesOf(plan, step.id).find(
        (d) => !d.done && !busy.has(d.id) && !sent.has(d.id),
      );
      if (first) {
        missing.push({
          stepId: step.id,
          title: step.title,
          needs: first.title,
        });
      }
      return !first;
    });
    found = kept.length < steps.length;
    steps = kept;
  }
  if (steps.length === 0) {
    const [first] = missing;
    return {
      error: first
        ? `"${first.title}" needs "${first.needs}" first, which is not done.`
        : "No step to execute that an agent does not already have",
      missing,
    };
  }
  const ids = new Set(steps.map((s) => s.id));
  const executions = new Map<string, string | undefined>();
  for (const { id } of steps) {
    executions.set(id, await options.executionOf(id));
  }
  const { maxRounds } = options;
  const startsRounds = new Set<string>();
  if (maxRounds !== undefined) {
    for (const s of steps) {
      if (!isReview(s)) continue;
      const before = await atelier.findOpenSeries({
        kind: PLAN_STEP_ORIGIN,
        id: s.id,
      });
      if (!s.rounds || !before || before !== executions.get(s.id)) {
        startsRounds.add(s.id);
      }
    }
  }
  if (
    options.changed ||
    startsRounds.size > 0 ||
    steps.some((s) => s.status === "blocked" || s.status === "waiting")
  ) {
    await atelier.upsertRecord(
      "plan",
      {
        ...plan,
        steps: plan.steps.map((s) => {
          if (!ids.has(s.id)) return s;
          const {
            note: _note,
            waitsFor: _waitsFor,
            alsoWaitsFor: _alsoWaitsFor,
            ...rest
          } = s;
          return {
            ...rest,
            status: "pending",
            ...(startsRounds.has(s.id)
              ? { rounds: { max: maxRounds ?? 0, sent: [] } }
              : {}),
          };
        }),
        updatedAt: new Date().toISOString(),
      },
      "default",
    );
  }
  const tasks: NewTask[] = [];
  for (const s of steps) {
    const execution = executions.get(s.id);
    tasks.push({
      ...stepTask(plan, s, agents[s.id]),
      ...(execution ? { series: execution } : {}),
    });
  }
  const signal = await atelier.emitSignal({
    signalTarget: "workspace",
    tasks,
  });
  await markPlanAsExecuted(atelier);
  return { signal, missing };
}

/** Steps lose the mark of what a grilling changed once the user sends the plan. */
async function markPlanAsExecuted(
  atelier: Pick<Atelier, "getSnapshot" | "upsertRecord">,
): Promise<void> {
  const { records } = await atelier.getSnapshot();
  for (const { id, data } of records.grillings ?? []) {
    const grilling = data as unknown as Grilling;
    if (!grilling.dependsOn.includes(PLAN) || grilling.executedAt) continue;
    await atelier.upsertRecord(
      "grillings",
      { ...data, executedAt: new Date().toISOString() },
      id,
    );
  }
}

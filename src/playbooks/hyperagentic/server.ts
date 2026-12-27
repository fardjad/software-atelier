import type { PlaybookServerContext } from "../../index.ts";
import { dependenciesOf, PLAN_STEP_SOURCE } from "./plan-step-tasks.ts";
import type { ExecutablePlan, PlanStepStatus, Question } from "./schemas.ts";

/**
 * Embedded Hyperagentic Playbook server routes.
 * Core mounts this strictly on an isolated sub-router at `/api/ext/hyperagentic-software/*`
 * and provides only storage-agnostic logical services (never root `app` or workspace paths).
 */
export function registerHyperagenticServerRoutes(
  ctx: PlaybookServerContext,
): void {
  const { router, service } = ctx;

  // Answer a question and optionally emit an answer-question signal
  router.post("/questions/:id/answer", async (c) => {
    return service.runExclusive(async () => {
      const id = c.req.param("id");
      const body = (await c.req.json()) as {
        selectedOptionIds?: readonly string[];
        freeText?: string;
        emitSignal?: boolean;
      };
      const existing = await service.getRecord("questions", id);
      if (!existing)
        return c.json({ error: `Question "${id}" not found` }, 404);
      const q = existing.data as unknown as Question;
      const now = new Date().toISOString();
      const updated = await service.upsertRecord(
        "questions",
        {
          ...(q as unknown as Record<string, unknown>),
          status: "answered",
          answer: {
            selectedOptionIds: body.selectedOptionIds ?? [],
            freeText: body.freeText ?? "",
            answeredAt: now,
          },
          updatedAt: now,
        },
        id,
      );
      // Work that waits for this question gets the answer with its own task.
      if (
        body.emitSignal !== false &&
        !(await service.isAwaited("questions", id))
      ) {
        await service.emitSignal({
          mode: "single",
          signalTarget: "workspace",
          items: [
            {
              action: "answer-question",
              phase: q.phase,
              target: { kind: "question", id, label: q.title },
              announces: { collection: "questions", id },
              message:
                [
                  ...(body.selectedOptionIds?.length
                    ? [`Selected: ${body.selectedOptionIds.join(", ")}`]
                    : []),
                  ...(body.freeText?.trim() ? [body.freeText.trim()] : []),
                ].join(" — ") || "Answered",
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

  // Accept a decision with the button in the browser
  router.post("/decisions/:id/accept", async (c) => {
    const id = c.req.param("id");
    const { revision, apply } = (await c.req.json()) as {
      revision?: string;
      apply?: boolean;
    };
    if (!revision) {
      return c.json({ error: "Say which revision you accept" }, 400);
    }
    const decision = await service.getRecord("decisions", id);
    if (!decision) return c.json({ error: `Decision "${id}" not found` }, 404);
    return service.runExclusive(async () => {
      const saved = await service.upsertRecord(
        "decisions",
        { ...decision.data, status: "accepted", approval: { kind: "button" } },
        id,
        { ifRevision: revision },
      );
      if (apply) {
        const { title = id } = decision.data as { title?: string };
        await service.emitSignal({
          mode: "single",
          signalTarget: "workspace",
          items: [
            {
              action: "apply-decision",
              phase: "discuss",
              target: { kind: "decision", id, label: title },
              message: `The user accepted the decision "${title}". Update the pages that it affects, for example with the operation incorporate-decision. Do not change the decision.`,
              metadata: { decisionId: id },
            },
          ],
        });
      }
      return c.json(saved);
    });
  });

  // Update a single Executable Plan step status
  router.patch("/plan/steps/:stepId", async (c) => {
    return service.runExclusive(async () => {
      const stepId = c.req.param("stepId");
      const body = (await c.req.json()) as {
        status: PlanStepStatus;
        note?: string;
      };
      const rec = await service.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Executable Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const now = new Date().toISOString();
      const nextSteps = plan.steps.map(({ waitsFor, ...s }) =>
        s.id === stepId
          ? {
              ...s,
              status: body.status,
              ...(body.note !== undefined ? { note: body.note } : {}),
              ...(body.status === "done" ? { completedAt: now } : {}),
            }
          : { ...s, ...(waitsFor ? { waitsFor } : {}) },
      );
      const saved = await service.upsertRecord(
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

  // Archive completed plan steps into plan.archivedSteps
  router.post("/plan/archive-done", async (c) => {
    return service.runExclusive(async () => {
      const rec = await service.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Executable Plan saved" }, 404);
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
      const saved = await service.upsertRecord(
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

  // Clear archived plan step history
  router.delete("/plan/archived", async (c) => {
    return service.runExclusive(async () => {
      const rec = await service.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Executable Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const active = new Set(plan.steps.map((s) => s.id));
      const cleared = new Set(
        (plan.archivedSteps ?? [])
          .map((s) => s.id)
          .filter((id) => !active.has(id)),
      );
      const now = new Date().toISOString();
      const saved = await service.upsertRecord(
        "plan",
        {
          ...(plan as unknown as Record<string, unknown>),
          steps: plan.steps.map((s) =>
            s.dependsOn
              ? {
                  ...s,
                  // These are done, so nothing has to wait for them.
                  dependsOn: s.dependsOn.filter((id) => !cleared.has(id)),
                }
              : s,
          ),
          archivedSteps: [],
          updatedAt: now,
        },
        "default",
      );
      return c.json({ ok: true, plan: saved });
    });
  });

  // Send one task for each actionable (pending / in-progress) plan step
  router.post("/plan/execute", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      stepIds?: readonly string[];
      /** The agents that the user chose, by step. The plan does not keep them. */
      agents?: Readonly<Record<string, string>>;
    };
    return service.runExclusive(async () => {
      const rec = await service.getRecord("plan", "default");
      if (!rec) return c.json({ error: "No Executable Plan saved" }, 404);
      const plan = rec.data as unknown as ExecutablePlan;
      const selected = body.stepIds ? new Set(body.stepIds) : null;
      const busy = new Set(
        await service.listUnfinishedSources(PLAN_STEP_SOURCE),
      );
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
      const missing: { stepId: string; title: string; needs: string }[] = [];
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
        return c.json(
          {
            error: first
              ? `"${first.title}" needs "${first.needs}" first, which is not done.`
              : "No step to execute that an agent does not already have",
            missing,
          },
          400,
        );
      }
      const ids = new Set(steps.map((s) => s.id));
      if (steps.some((s) => s.status === "blocked" || s.status === "waiting")) {
        await service.upsertRecord(
          "plan",
          {
            ...plan,
            steps: plan.steps.map((s) => {
              if (!ids.has(s.id)) return s;
              const { note: _note, waitsFor: _waitsFor, ...rest } = s;
              return { ...rest, status: "pending" };
            }),
            updatedAt: new Date().toISOString(),
          },
          "default",
        );
      }
      const signal = await service.emitSignal({
        mode: steps.length === 1 ? "single" : "batch",
        signalTarget: "workspace",
        items: steps.map((s) => ({
          action: "execute-plan",
          phase: "plan",
          target: { kind: "plan-step", id: s.id, label: s.title },
          source: { kind: PLAN_STEP_SOURCE, id: s.id },
          ...(body.agents?.[s.id] ? { agent: body.agents[s.id] } : {}),
          message: `Execute this step of the plan "${plan.title}": ${s.title}${s.description ? `\n${s.description}` : ""}`,
        })),
      });
      return c.json({ signal, missing }, 201);
    });
  });
}

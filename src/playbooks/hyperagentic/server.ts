import type { PlaybookServerContext } from "../../index.ts";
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
      const nextSteps = plan.steps.map((s) =>
        s.id === stepId
          ? {
              ...s,
              status: body.status,
              ...(body.note !== undefined ? { note: body.note } : {}),
              ...(body.status === "done" ? { completedAt: now } : {}),
            }
          : s,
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
      const now = new Date().toISOString();
      const saved = await service.upsertRecord(
        "plan",
        {
          ...(plan as unknown as Record<string, unknown>),
          archivedSteps: [],
          updatedAt: now,
        },
        "default",
      );
      return c.json({ ok: true, plan: saved });
    });
  });

  // Emit execute-plan signal for actionable (pending / in-progress) plan steps
  router.post("/plan/execute", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      stepIds?: readonly string[];
    };
    const rec = await service.getRecord("plan", "default");
    if (!rec) return c.json({ error: "No Executable Plan saved" }, 404);
    const plan = rec.data as unknown as ExecutablePlan;
    const selectedSet = body.stepIds ? new Set(body.stepIds) : null;
    const actionable = plan.steps.filter((s) => {
      const st = s.status ?? "pending";
      const okStatus = st === "pending" || st === "in-progress";
      return okStatus && (!selectedSet || selectedSet.has(s.id));
    });
    if (actionable.length === 0) {
      return c.json({ error: "No actionable plan steps" }, 400);
    }
    const signal = await service.emitSignal({
      mode: "batch",
      signalTarget: "workspace",
      items: [
        {
          action: "execute-plan",
          phase: "plan",
          target: {
            kind: "plan-step",
            id: "plan-todos",
            label: `${actionable.length} actionable plan steps`,
          },
          message: [
            "Execute the following actionable plan step(s) in the codebase:",
            ...actionable.map(
              (s) => `- [${s.id}] ${s.title}: ${s.description}`,
            ),
            "",
            "Verification checks to pass:",
            ...plan.checks.map(
              (chk) =>
                `- ${chk.label ?? chk.description ?? chk.id} (\`${chk.command ?? ""}\`)`,
            ),
            "",
            "Documentation & report:",
            "- Update any affected project documentation (README, docs/, references, CLI/API docs) before submitting the post-build report (`atelier record upsert --collection report --id default`).",
          ].join("\n"),
          metadata: {
            planTitle: plan.title,
            stepIds: actionable.map((s) => s.id),
          },
        },
      ],
    });
    return c.json({ signal }, 201);
  });
}

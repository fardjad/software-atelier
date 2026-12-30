import {
  detectDirectedCycles,
  type PlaybookValidator,
  type RoleCatalog,
  recordArtifactId,
  type ValidationIssue,
} from "../../../../model/index.ts";
import { overlappingReviews } from "./plan-review.ts";
import type { ExecutablePlan } from "./schemas.ts";

export const validatePlanPage: PlaybookValidator = (input) => {
  const planTemplateIds = new Set(
    input.templates
      .filter((t) => t.blocks.includes("executable-plan-spec"))
      .map((t) => t.id),
  );
  if (input.pages.some((p) => planTemplateIds.has(p.pageType))) return [];

  return (input.records?.plan ?? []).flatMap((rec): ValidationIssue[] => {
    const plan = rec.data as unknown as ExecutablePlan;
    const open = plan.steps.filter((s) => s.status !== "done").length;
    if (open === 0) return [];
    const artifactId = `record:plan:${rec.id}`;
    return [
      {
        severity: "warning",
        category: "reference",
        code: "plan-without-page",
        artifactId,
        location: artifactId,
        message: `Plan "${plan.title}" has ${open} unfinished step(s), but no page shows it in the browser.`,
        suggestion:
          "Create one with `atelier page upsert --phase plan --type executable-plan`.",
      },
    ];
  });
};

export const validatePlanSteps: PlaybookValidator = (input) =>
  (input.records?.plan ?? []).flatMap((rec) =>
    planStepIssues(
      rec.data as unknown as ExecutablePlan,
      `record:plan:${rec.id}`,
      input.roles,
    ),
  );

export const validateReviewOverlap: PlaybookValidator = (input) =>
  (input.records?.plan ?? []).flatMap((rec): ValidationIssue[] => {
    const artifactId = recordArtifactId("plan", rec.id);
    return overlappingReviews(rec.data as unknown as ExecutablePlan).map(
      ({ first, second, step }) => ({
        severity: "warning",
        category: "plan",
        code: "plan-reviews-overlap",
        artifactId,
        location: `${artifactId}:${second.id}`,
        message: `The reviews "${first.title}" and "${second.title}" can run at the same time, and both look at "${step.title}". The findings of the second one would then wait for a click.`,
        suggestion: `Let "${second.title}" depend on "${first.title}": add \`${first.id}\` to the \`dependsOn\` of \`${second.id}\`.`,
      }),
    );
  });

function planStepIssues(
  plan: ExecutablePlan,
  artifactId: string,
  catalog: RoleCatalog | undefined,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const report = (
    severity: ValidationIssue["severity"],
    code: string,
    stepId: string,
    message: string,
    suggestion?: string,
  ) =>
    issues.push({
      severity,
      category: "plan",
      code,
      artifactId,
      location: `${artifactId}:${stepId}`,
      message,
      ...(suggestion ? { suggestion } : {}),
    });
  const known = new Set(
    [...plan.steps, ...(plan.archivedSteps ?? [])].map((s) => s.id),
  );

  for (const { id, title, role, dependsOn, status } of plan.steps) {
    // A finished step can have a role that does not exist any more.
    if (
      catalog &&
      role &&
      status !== "done" &&
      !catalog.roles.some((r) => r.id === role)
    ) {
      report(
        "error",
        "plan-step-unknown-role",
        id,
        `Step "${title}" has the unknown role "${role}".`,
        `Use one of ${catalog.roles.map((r) => r.id).join(", ")}.`,
      );
    }
    for (const dep of dependsOn ?? []) {
      if (!known.has(dep)) {
        report(
          "error",
          "plan-step-missing-dependency",
          id,
          `Step "${title}" depends on "${dep}", which does not exist.`,
        );
      }
    }
  }
  const cycles = detectDirectedCycles(
    plan.steps.map((s) => s.id),
    (id) => plan.steps.find((s) => s.id === id)?.dependsOn ?? [],
  );
  for (const cycle of cycles) {
    report(
      "error",
      "plan-step-cycle",
      cycle[0] ?? "",
      `These steps depend on each other, so none can start: ${cycle.join(" → ")}.`,
    );
  }
  return issues;
}

export const validateArchivedMeasures = (
  input: Parameters<PlaybookValidator>[0],
  archived: ReadonlySet<string>,
) => {
  return (input.records?.plan ?? []).flatMap((rec): ValidationIssue[] => {
    const plan = rec.data as unknown as ExecutablePlan;
    if (plan.steps.every((s) => s.status === "done")) return [];
    const artifactId = recordArtifactId("plan", rec.id);
    return (plan.measures ?? [])
      .filter((m) => archived.has(m.id))
      .map((m) => ({
        severity: "warning",
        category: "plan",
        code: "plan-measure-id-reused",
        artifactId,
        location: `${artifactId}:${m.id}`,
        message: `The measure "${m.name}" has the id "${m.id}", which a plan in an iteration already uses. A result that was recorded for the old plan would count for this one.`,
        suggestion: "Give the measure a new id.",
      }));
  });
};

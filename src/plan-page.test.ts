import { expect, test } from "bun:test";
import {
  agentCatalogOf,
  CORE_AGENTS,
  extendAgentCatalog,
  type PageDocument,
} from "./model/index.ts";
import { lacksReview } from "./playbooks/hyperagentic/plan-review.ts";
import { DEFAULT_PLAYBOOK_ID } from "./playbooks/hyperagentic/playbook.ts";
import { planSchema } from "./playbooks/hyperagentic/schemas.ts";
import { HYPERAGENTIC_DOCUMENT_TEMPLATES } from "./playbooks/hyperagentic/templates.ts";
import { HYPERAGENTIC_VALIDATORS } from "./playbooks/hyperagentic/validators.ts";
import { BUILTIN_PLAYBOOK_BUNDLES } from "./playbooks/index.ts";

function planIssues(docType: string, stepStatuses: readonly string[]) {
  return issuesOf(
    docType,
    stepStatuses.map((status, i) => ({ id: `s${i}`, status })),
  );
}

function issuesOf(
  docType: string,
  steps: readonly object[],
  archivedSteps: readonly object[] = [],
) {
  const page: PageDocument = {
    slug: "some-page",
    phase: "plan",
    docType,
    order: 1,
    title: "Some page",
    summary: "",
    body: "",
    updatedAt: "",
  };
  const plan = {
    id: "default",
    collection: "plan",
    data: { title: "My plan", steps, archivedSteps },
    updatedAt: "",
  };
  return HYPERAGENTIC_VALIDATORS.flatMap((validate) =>
    validate({
      pages: [page],
      templates: HYPERAGENTIC_DOCUMENT_TEMPLATES,
      records: { plan: [plan] },
      agents: agentCatalogOf(BUILTIN_PLAYBOOK_BUNDLES, DEFAULT_PLAYBOOK_ID),
    }),
  );
}

test("a plan with unfinished steps needs a page that shows it", () => {
  expect(planIssues("note", ["done", "pending", "on-hold"])).toMatchObject([
    {
      severity: "warning",
      code: "plan-without-page",
      message:
        'Plan "My plan" has 2 unfinished step(s), but no page shows it in the browser.',
    },
  ]);
  expect(planIssues("executable-plan", ["pending"])).toEqual([]);
  expect(planIssues("note", ["done"])).toEqual([]);
  expect(planIssues("note", [])).toEqual([]);
});

test("a plan keeps fields that this version does not know", () => {
  const step = { id: "a", title: "A", description: "", status: "pending" };
  const plan = planSchema.parse({
    title: "My plan",
    later: 1,
    steps: [{ ...step, later: ["x"] }],
    checks: [{ id: "c", kind: "invariant", later: true }],
  });
  expect(plan).toMatchObject({
    later: 1,
    steps: [{ ...step, later: ["x"] }],
    checks: [{ id: "c", later: true }],
  });
});

test("a capability that no agent has is a warning, and an old step without one is fine", () => {
  const catalog = extendAgentCatalog(CORE_AGENTS, {
    capabilities: [
      { id: "juggle", description: "Juggle", editsProjectFiles: false },
    ],
  });
  const issues = (step: object) =>
    HYPERAGENTIC_VALIDATORS.flatMap((validate) =>
      validate({
        pages: [],
        templates: [],
        agents: catalog,
        records: {
          plan: [
            {
              id: "default",
              collection: "plan",
              data: { title: "P", steps: [{ id: "a", title: "A", ...step }] },
              updatedAt: "",
            },
          ],
        },
      }),
    )
      .filter((i) => i.code.startsWith("plan-step-"))
      .map((i) => [i.severity, i.code]);
  expect(issues({ capability: "juggle" })).toEqual([
    ["warning", "plan-step-without-agent"],
  ]);
  expect(issues({ capability: "juggle", status: "done" })).toEqual([]);
  expect(issues({})).toEqual([]);
});

test("steps name a capability that exists and steps that come first", () => {
  const step = (id: string, rest: object = {}) => ({
    id,
    title: id.toUpperCase(),
    status: "pending",
    ...rest,
  });
  const issues = (...steps: object[]) =>
    issuesOf("executable-plan", steps, [step("old", { status: "done" })]).map(
      (i) => `${i.severity} ${i.message}`,
    );
  expect(
    issues(
      step("a"),
      step("b", { capability: "implement", dependsOn: ["a", "old"] }),
      step("c", { capability: "review", dependsOn: ["b"] }),
    ),
  ).toEqual([]);
  expect(issues(step("a", { capability: "juggle" }))).toEqual([
    'error Step "A" has the unknown capability "juggle".',
  ]);
  expect(issues(step("a", { dependsOn: ["gone"] }))).toEqual([
    'error Step "A" depends on "gone", which does not exist.',
  ]);
  expect(
    issues(
      step("a", { dependsOn: ["c"] }),
      step("b", { dependsOn: ["a"] }),
      step("c", { dependsOn: ["b"] }),
    ),
  ).toEqual([
    "error These steps depend on each other, so none can start: a → c → b → a.",
  ]);
});

test("a plan says when nobody reviews its code", () => {
  const step = (
    capability?: string,
    status: "pending" | "done" | "on-hold" = "pending",
  ) => ({ status, ...(capability ? { capability } : {}) });
  expect(lacksReview([step("implement")])).toBe(true);
  expect(lacksReview([step("implement-hard"), step("author")])).toBe(true);
  expect(lacksReview([step("implement"), step("review")])).toBe(false);
  // This review is over, or is not going to happen.
  expect(lacksReview([step("implement"), step("review", "done")])).toBe(true);
  expect(lacksReview([step("implement"), step("review", "on-hold")])).toBe(
    true,
  );
  // Nothing is going to change code.
  expect(lacksReview([step("implement", "done")])).toBe(false);
  expect(lacksReview([step("author"), step()])).toBe(false);
});

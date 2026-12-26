import { expect, test } from "bun:test";
import type { PageDocument } from "./model/index.ts";
import { HYPERAGENTIC_DOCUMENT_TEMPLATES } from "./playbooks/hyperagentic/templates.ts";
import { HYPERAGENTIC_VALIDATORS } from "./playbooks/hyperagentic/validators.ts";

function planIssues(docType: string, stepStatuses: readonly string[]) {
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
  const steps = stepStatuses.map((status, i) => ({ id: `s${i}`, status }));
  const plan = {
    id: "default",
    collection: "plan",
    data: { title: "My plan", steps },
    updatedAt: "",
  };
  return HYPERAGENTIC_VALIDATORS.flatMap((validate) =>
    validate({
      pages: [page],
      templates: HYPERAGENTIC_DOCUMENT_TEMPLATES,
      records: { plan: [plan] },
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

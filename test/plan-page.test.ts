import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BlockRenderProps, ClientSnapshot } from "../src/client.ts";
import { type Page, roleCatalogOf } from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_ID } from "../src/playbooks/hyperagentic/application/playbook/index.ts";
import { HYPERAGENTIC_CLIENT } from "../src/playbooks/hyperagentic/infrastructure/web-ui/client.tsx";
import {
  lacksReview,
  planSchema,
} from "../src/playbooks/hyperagentic/model/plans/index.ts";
import {
  HYPERAGENTIC_PAGE_TEMPLATES,
  HYPERAGENTIC_VALIDATORS,
} from "../src/playbooks/hyperagentic/model/playbook/index.ts";

import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";

function planIssues(pageType: string, stepStatuses: readonly string[]) {
  return issuesOf(
    pageType,
    stepStatuses.map((status, i) => ({
      id: `s${i}`,
      status,
      carriesOut: ["some-page"],
    })),
  );
}

function issuesOf(
  pageType: string,
  steps: readonly object[],
  archivedSteps: readonly object[] = [],
) {
  const page: Page = {
    slug: "some-page",
    phase: "plan",
    pageType,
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
      templates: HYPERAGENTIC_PAGE_TEMPLATES,
      records: { plan: [plan] },
      roles: roleCatalogOf(EMBEDDED_PLAYBOOK_BUNDLES, EMBEDDED_PLAYBOOK_ID),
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

test("steps name a role that exists and steps that come first", () => {
  const step = (id: string, rest: object = {}) => ({
    id,
    title: id.toUpperCase(),
    status: "pending",
    carriesOut: ["some-page"],
    ...rest,
  });
  const issues = (...steps: object[]) =>
    issuesOf("executable-plan", steps, [step("old", { status: "done" })]).map(
      (i) => `${i.severity} ${i.message}`,
    );
  expect(
    issues(
      step("a"),
      step("b", { role: "hyperagentic.implementer", dependsOn: ["a", "old"] }),
      step("c", { role: "hyperagentic.reviewer", dependsOn: ["b"] }),
    ),
  ).toEqual([]);
  expect(issues(step("a", { role: "juggle" }))).toEqual([
    'error Step "A" has the unknown role "juggle".',
  ]);
  // It is over, so a role that is gone or missing does not matter.
  expect(issues(step("a", { role: "juggle", status: "done" }))).toEqual([]);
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
    role?: string,
    status: "pending" | "done" | "on-hold" = "pending",
  ) => ({ status, ...(role ? { role } : {}) });
  expect(lacksReview([step("hyperagentic.implementer")])).toBe(true);
  expect(
    lacksReview([step("hyperagentic.engineer"), step("hyperagentic.editor")]),
  ).toBe(true);
  expect(
    lacksReview([
      step("hyperagentic.implementer"),
      step("hyperagentic.reviewer"),
    ]),
  ).toBe(false);
  // This review is over, or is not going to happen.
  expect(
    lacksReview([
      step("hyperagentic.implementer"),
      step("hyperagentic.reviewer", "done"),
    ]),
  ).toBe(true);
  expect(
    lacksReview([
      step("hyperagentic.implementer"),
      step("hyperagentic.reviewer", "on-hold"),
    ]),
  ).toBe(true);
  // Nothing is going to change code.
  expect(lacksReview([step("hyperagentic.implementer", "done")])).toBe(false);
  expect(lacksReview([step("hyperagentic.editor"), step()])).toBe(false);
});

test("a page cannot show a question that does not exist", () => {
  const page = (id: string) => ({
    slug: "crash",
    body: `Text\n\n[[hyperagentic:question:${id}]]`,
  });
  const codes = (id: string) =>
    HYPERAGENTIC_VALIDATORS.flatMap((validate) =>
      validate({
        templates: [],
        pages: [page(id)],
        records: { questions: [{ id: "q-crash", data: { id: "q-crash" } }] },
      } as unknown as Parameters<typeof validate>[0]),
    ).map((issue) => issue.code);
  expect(codes("q-crash")).not.toContain("page-broken-question-embed");
  expect(codes("q-gone")).toContain("page-broken-question-embed");
});

/** An id, the ids of the steps that come first, and other fields. */
type Row = readonly [string, (readonly string[])?, object?];

/** The overlap warnings for a plan with these steps. */
function overlaps(steps: readonly Row[], archived: readonly object[] = []) {
  return issuesOf(
    "executable-plan",
    steps.map(([id, dependsOn = [], more = {}]) => ({
      id,
      title: id,
      status: "pending",
      dependsOn,
      ...more,
    })),
    archived,
  ).filter((i) => i.code === "plan-reviews-overlap");
}

const review = (...carriesOut: string[]) => ({
  role: "hyperagentic.reviewer",
  carriesOut,
});
const forPage = (...carriesOut: string[]) => ({ carriesOut });

test("two reviews of the same step that do not wait for each other get a warning", () => {
  expect(
    overlaps([
      ["rename"],
      ["code", ["rename"], review()],
      ["docs", ["rename"], review()],
    ]),
  ).toMatchObject([
    {
      severity: "warning",
      message:
        'The reviews "code" and "docs" can run at the same time, and both look at "rename". The findings of the second one would then wait for a click.',
      suggestion:
        'Let "docs" depend on "code": add `code` to the `dependsOn` of `docs`.',
    },
  ]);
  // They also look at it through other steps.
  expect(
    overlaps([
      ["rename"],
      ["help", ["rename"]],
      ["code", ["rename"], review()],
      ["docs", ["help"], review()],
    ]),
  ).toHaveLength(1);
});

test("reviews that wait for each other can look at the same step", () => {
  expect(
    overlaps([
      ["rename"],
      ["code", ["rename"], review()],
      ["docs", ["rename", "code"], review()],
    ]),
  ).toEqual([]);
  // Also through other steps, and one that is archived by now.
  for (const archived of [false, true]) {
    const between = { id: "fix", title: "fix", dependsOn: ["code"] };
    expect(
      overlaps(
        [
          ["rename"],
          ["code", ["rename"], review()],
          ...(archived ? [] : [["fix", ["code"]] satisfies Row]),
          ["docs", ["rename", "fix"], review()],
        ],
        archived ? [between] : [],
      ),
    ).toEqual([]);
  }
});

test("a review does not look past an earlier review", () => {
  expect(
    overlaps([
      ["rename"],
      ["first", ["rename"], review()],
      ["help", ["first"]],
      ["second", ["help"], review()],
      // It does not wait for the second one, which only looks at the help.
      ["other", ["rename"], review()],
    ]).map((i) => i.location),
  ).toEqual(["record:plan:default:other"]);
});

test("a review that names its pages only looks at their steps", () => {
  const steps = [
    ["cli", [], forPage("output")],
    ["save", ["cli"], forPage("crash")],
    ["output-review", ["cli"], review("output")],
    ["crash-review", ["save"], review("crash")],
  ] satisfies Row[];
  expect(overlaps(steps)).toEqual([]);
  expect(
    overlaps([...steps, ["both", ["save"], review("output", "crash")]]),
  ).toHaveLength(2);
  // A review of an older plan names no pages, so all that it waits for counts.
  expect(
    overlaps([...steps, ["old", ["save"], review()]]).map((i) => i.location),
  ).toEqual(["record:plan:default:old", "record:plan:default:old"]);
});

test("reviews and steps that are over or on hold do not count", () => {
  for (const status of ["done", "on-hold"]) {
    expect(
      overlaps([
        ["rename"],
        ["code", ["rename"], review()],
        ["docs", ["rename"], { ...review(), status }],
      ]),
    ).toEqual([]);
    expect(
      overlaps([
        ["rename", [], { status }],
        ["code", ["rename"], review()],
        ["docs", ["rename"], review()],
      ]),
    ).toEqual([]);
  }
  expect(
    overlaps(
      [
        ["code", ["rename"], review()],
        ["docs", ["rename"], review()],
      ],
      [{ id: "rename", title: "rename" }],
    ),
  ).toEqual([]);
});

test("executable-plan renders Markdown in plan, step, review, and report fields", () => {
  const PlanBlock = HYPERAGENTIC_CLIENT.blocks?.["executable-plan-spec"];
  expect(PlanBlock).toBeDefined();
  if (!PlanBlock) return;

  const page: Page = {
    slug: "release-0-3-0",
    phase: "plan",
    pageType: "executable-plan",
    order: 1,
    title: "Release plan",
    summary: "",
    body: "",
    updatedAt: "",
  };
  const plan = {
    id: "default",
    title: "Plan `v0.3.0`",
    intent: "Set `version` and follow [Release](page:solution-old-release).",
    constraints: [],
    invariants: ["Run `bun test` once."],
    checks: [
      {
        id: "chk-1",
        label: "Check `lint`",
        description: "Run `bun run check` before pushing.",
        kind: "invariant",
      },
    ],
    steps: [
      {
        id: "step-1",
        title: "Step `one`",
        description: "Inspect `package.json`.",
        status: "pending",
        role: "hyperagentic.implementer",
        dependsOn: [],
        acceptance: [
          "Meets [Decision](/initiatives/software-atelier/views/decisions#record-d1) and `checks`.",
        ],
        note: "Checked `package.json` and **CHANGELOG**.",
        findings: {
          from: "step-2",
          text: "Fix `src/foo.ts` first.",
        },
      },
      {
        id: "step-2",
        title: "Review",
        description: "",
        status: "done",
        role: "hyperagentic.reviewer",
        dependsOn: ["step-1"],
        rounds: {
          max: 3,
          sent: [
            {
              at: "2026-12-28T21:09:32.335Z",
              text: "Fails at `scripts/check.ts:10`.",
              about: ["step-1"],
            },
          ],
        },
        result: {
          next: "Commit `CHANGELOG.md` next.",
          checks: [
            {
              check:
                "Meets [Plan](/initiatives/software-atelier/views/decisions#record-p1).",
              result: "passed",
              note: "via `bun test`",
            },
          ],
        },
      },
    ],
    archivedSteps: [
      {
        id: "old-1",
        title: "Old `step`",
        description: "",
        status: "done",
        note: "Updated `docs/readme.md`.",
      },
    ],
  };
  const report = {
    status: "partial",
    summary: "Summary with `code`.",
    checkResults: [
      {
        checkId: "chk-1",
        passed: true,
        details: "Passed `biome`.",
      },
    ],
    updatedAt: "2026-12-28T22:05:00.000Z",
  };
  const snapshot = {
    initiative: { id: "software-atelier" },
    pages: [page],
    records: {
      plan: [{ id: "default", collection: "plan", data: plan, updatedAt: "" }],
      report: [
        { id: "default", collection: "report", data: report, updatedAt: "" },
      ],
    },
    signals: [],
    iterations: [],
    agents: { catalog: { roles: [] }, running: [], external: [] },
    drift: { edges: [] },
  } as unknown as ClientSnapshot;

  const html = renderToStaticMarkup(
    createElement(PlanBlock, {
      page,
      snapshot,
      onReload: () => {},
    } as unknown as BlockRenderProps),
  );

  // Plan title, intent, invariants, checks
  expect(html).toContain(">v0.3.0</code>");
  expect(html).toContain(">version</code>");
  expect(html).toContain(">Release</a>");
  expect(html).toContain(">bun test</code>");
  expect(html).toContain(">bun run check</code>");
  // Step title, acceptance link, note, findings
  expect(html).toContain(">one</code>");
  expect(html).toContain(">Decision</a>");
  expect(html).toContain(">checks</code>");
  expect(html).toContain(">package.json</code>");
  expect(html).toContain(">CHANGELOG</strong>");
  expect(html).toContain(">src/foo.ts</code>");
  // Review rounds and step result checks/note/next
  expect(html).toContain(">scripts/check.ts:10</code>");
  expect(html).toContain(">CHANGELOG.md</code>");
  expect(html).toContain(">Plan</a>");
  expect(html).toContain(">bun test</code>");
  // Build report
  expect(html).toContain(">code</code>");
  expect(html).toContain(">lint</code>");
  expect(html).toContain(">biome</code>");
});

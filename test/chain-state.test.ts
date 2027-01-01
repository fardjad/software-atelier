/** What belongs to the chain of a problem, and what is missing in it. */
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BlockRenderProps, ClientSnapshot } from "../src/client.ts";
import type { Iteration, Page } from "../src/model/index.ts";
import { HyperagenticGrillingTreeBlock } from "../src/playbooks/hyperagentic/infrastructure/web-ui/grilling/grilling-tree.tsx";
import {
  type ChainState,
  chainsOf,
  type IterationArtifacts,
  openQuestionsOn,
} from "../src/playbooks/hyperagentic/model/chains/index.ts";
import { HYPERAGENTIC_PAGE_TEMPLATES } from "../src/playbooks/hyperagentic/model/playbook/index.ts";

const PHASES: Readonly<Record<string, string>> = {
  "problem-brief": "discover",
  "domain-model": "model",
};

/** A page. Without `phase`, it is in the phase of its type, or else in Discuss. */
const page = (
  slug: string,
  pageType: string,
  dependsOn: readonly string[] = [],
  more: Partial<Page> = {},
): Page => ({
  slug,
  pageType,
  dependsOn,
  phase: PHASES[pageType] ?? "discuss",
  order: 1,
  title: slug,
  summary: "",
  body: `About ${slug}`,
  updatedAt: "",
  ...more,
});
const problem = (slug: string, more: Partial<Page> = {}) =>
  page(slug, "problem-brief", [], more);
const model = (slug: string, dependsOn: readonly string[], more = {}) =>
  page(slug, "note", dependsOn, { phase: "model", ...more });

interface Input {
  readonly pages: readonly Page[];
  readonly decisions?: readonly object[];
  readonly questions?: readonly object[];
  readonly chains?: readonly object[];
  readonly grillings?: readonly object[];
  readonly measures?: readonly object[];
  readonly steps?: readonly object[];
  readonly archivedSteps?: readonly object[];
  readonly drifted?: readonly string[];
  readonly artifacts?: IterationArtifacts;
}

function stateOf({
  steps = [],
  archivedSteps = [],
  drifted = [],
  artifacts,
  pages,
  ...records
}: Input): ChainState {
  const list = (items: readonly object[] = []) =>
    items.map((data) => {
      const { id } = data as { id: string };
      return { id, collection: "", data: { ...data }, updatedAt: "" };
    });
  return {
    pages,
    templates: HYPERAGENTIC_PAGE_TEMPLATES,
    records: {
      decisions: list(records.decisions),
      questions: list(records.questions),
      chains: list(records.chains),
      grillings: list(records.grillings),
      measures: list(records.measures),
      plan: list([{ id: "default", steps, archivedSteps }]),
    },
    drift: {
      nodes: drifted.map((slug) => ({ id: `page:${slug}`, drifted: true })),
    } as unknown as ChainState["drift"],
    iterations: artifacts
      ? [{ id: "i", pagesByPhase: {}, artifacts } as unknown as Iteration]
      : [],
  };
}

const chainOf = (slug: string, input: Input) => {
  const found = chainsOf(stateOf(input)).find((c) => c.problem.slug === slug);
  if (!found) throw new Error(`There is no chain for ${slug}`);
  return found;
};
const gapOf = (slug: string, input: Input) => chainOf(slug, input).gap?.kind;

const accepted = (id: string, ...problems: string[]) => ({
  id,
  title: id,
  status: "accepted",
  problems,
});
const needsModel = (slug: string, value: boolean) => ({
  id: `chain-${slug}`,
  problem: slug,
  needsModel: value,
  needsImpact: false,
});
const done = { status: "done" };
const step = (id: string, carriesOut: readonly string[], more = {}) => ({
  id,
  title: id,
  status: "pending",
  role: "hyperagentic.engineer",
  carriesOut,
  ...more,
});
const review = (id: string, dependsOn: readonly string[], more = {}) => ({
  id,
  title: id,
  status: "pending",
  role: "hyperagentic.reviewer",
  dependsOn,
  ...more,
});
const question = (id: string, phase: string, title = id) => ({
  id,
  phase,
  title,
  prompt: "",
  options: [],
  status: "open",
});
const shows = (...ids: string[]) => ({
  body: ids.map((id) => `[[hyperagentic:question:${id}]]`).join("\n\n"),
});

/** A chain in which everything is done. */
const FINISHED = {
  pages: [
    problem("a"),
    page("about-a", "note", ["a"]),
    model("m", ["about-a"]),
  ],
  decisions: [accepted("d", "a")],
  chains: [needsModel("a", true)],
  steps: [step("s", ["a"], done)],
} satisfies Input;

describe("the gaps of a chain", () => {
  const [a, aboutA, m] = FINISHED.pages as [Page, Page, Page];
  const template = (id: string) =>
    HYPERAGENTIC_PAGE_TEMPLATES.find((t) => t.id === id)?.initialBody ?? "";

  test("a finished chain has none", () => {
    const chain = chainOf("a", FINISHED);
    expect(chain.gap).toBeNull();
    expect(chain.parts).toEqual({
      problem: "done",
      discuss: "done",
      model: "done",
      plan: "done",
      impact: "not-needed",
    });
  });

  const cases: readonly [string, Partial<Input>, object][] = [
    [
      "the problem is empty",
      { pages: [{ ...a, body: " " }, aboutA, m] },
      { kind: "not-described", part: "problem", about: "a" },
    ],
    [
      "the problem is the text of its template",
      { pages: [{ ...a, body: template("problem-brief") }, aboutA, m] },
      { kind: "not-described", part: "problem", about: "a" },
    ],
    [
      "no page discusses it",
      { pages: [a, m] },
      { kind: "no-discussion", part: "discuss" },
    ],
    [
      "nobody has written the discussion",
      { pages: [a, { ...aboutA, body: "" }, m] },
      { kind: "no-discussion", part: "discuss", about: "about-a" },
    ],
    [
      "a page is drifted",
      { drifted: ["m"] },
      { kind: "drifted", part: "model", about: "m" },
    ],
    [
      "a question is open",
      {
        pages: [a, { ...aboutA, ...shows("q") }, m],
        questions: [question("q", "discuss")],
      },
      { kind: "open-question", part: "discuss", about: "q" },
    ],
    [
      "a decision waits for the user",
      {
        decisions: [
          accepted("d", "a"),
          { ...accepted("e", "a"), status: "proposed" },
        ],
      },
      { kind: "to-accept", part: "discuss", about: "e" },
    ],
    [
      "the only decision was replaced",
      { decisions: [{ ...accepted("d", "a"), status: "replaced" }] },
      { kind: "no-decision", part: "discuss" },
    ],
    [
      "nobody said if it needs a model",
      { chains: [] },
      { kind: "model-unknown", part: "model" },
    ],
    [
      "the model is missing",
      { pages: [a, aboutA] },
      { kind: "no-model", part: "model" },
    ],
    [
      "nobody has written the model",
      { pages: [a, aboutA, { ...m, body: "" }] },
      { kind: "no-model", part: "model", about: "m" },
    ],
    [
      "no step carries it out",
      { steps: [step("s", ["other"])] },
      { kind: "no-step", part: "plan" },
    ],
    [
      "a step is not done",
      { steps: [step("s", ["a"], done), step("t", ["about-a"])] },
      { kind: "step-not-done", part: "plan", about: "t" },
    ],
  ];
  for (const [name, change, gap] of cases) {
    test(name, () => {
      expect(chainOf("a", { ...FINISHED, ...change }).gap).toEqual(
        gap as never,
      );
    });
  }

  test("the first gap comes first, and each part says how far it is", () => {
    const { gap, parts } = chainOf("a", { pages: [problem("a")] });
    expect(gap?.kind).toBe("no-discussion");
    expect(parts).toEqual({
      problem: "done",
      discuss: "missing",
      model: "unfinished",
      plan: "missing",
      impact: "unfinished",
    });
  });

  test("the decision log discusses no problem, and a link in a text does not count", () => {
    const log = page("log", "decision-log", ["a"]);
    const mention = page("x", "note", [], { body: "[a](page:a)" });
    expect(gapOf("a", { ...FINISHED, pages: [a, log, mention] })).toBe(
      "no-discussion",
    );
    // A model that names only the problem still depends on all discussions.
    expect(
      gapOf("a", { ...FINISHED, pages: [a, aboutA, model("m", ["a"])] }),
    ).toBe("no-model");
  });
});

describe("the impact of a chain", () => {
  const WORK_DONE = "2027-01-10T00:00:00.000Z";
  const goal = { kind: "number", compare: "at-most", value: 10, unit: "KB" };
  const impact = (slug: string, problems: string[]): Page => ({
    ...page(slug, "impact", problems),
    phase: "impact",
  });
  const measure = (id: string, values: readonly [string, number][] = []) => ({
    ...{ id, page: "i", name: id, goal },
    results: values.map(([at, value]) => ({ goal, value, at, evidence: "" })),
  });
  const { needsImpact: _, ...unsaid } = needsModel("a", true);
  /** Its steps are done, and it has an impact page with these measures. */
  const withMeasures = (...measures: object[]): Input => ({
    ...FINISHED,
    chains: [unsaid],
    pages: [...FINISHED.pages, impact("i", ["a"])],
    steps: [step("s", ["a"], { ...done, completedAt: WORK_DONE })],
    measures,
  });

  test("somebody says if it needs an impact page, before the steps", () => {
    const input = { ...FINISHED, chains: [unsaid], steps: [] };
    expect(chainOf("a", input).gaps).toEqual([
      { kind: "impact-unknown", part: "impact" },
      { kind: "no-step", part: "plan" },
    ]);
  });

  test("it needs a page with a measure, and a page answers that it needs one", () => {
    const needed = { ...unsaid, needsImpact: true };
    expect(chainOf("a", { ...FINISHED, chains: [needed] }).gap).toEqual({
      ...{ kind: "no-impact", part: "impact" },
    });
    expect(chainOf("a", withMeasures()).gap).toEqual({
      ...{ kind: "no-impact", part: "impact", about: "i" },
    });
  });

  test("each measure needs a result from after the work, and each goal has to be met", () => {
    const before: [string, number] = ["2027-01-09T00:00:00.000Z", 3];
    const after = (value: number): [string, number] => [
      "2027-01-11T00:00:00.000Z",
      value,
    ];
    const kinds = (...measures: object[]) =>
      chainOf("a", withMeasures(...measures)).gaps.map((g) => [
        g.kind,
        g.about,
      ]);
    expect(
      kinds(measure("m-1", [before]), measure("m-2", [after(12)])),
    ).toEqual([
      ["not-measured", "m-1"],
      ["goal-not-met", "m-2"],
    ]);
    const ready = chainOf("a", withMeasures(measure("m-1", [after(3)])));
    expect([ready.gap, ready.parts.impact]).toEqual([null, "done"]);
  });

  test("a shared page waits for the steps of all its chains", () => {
    const input = withMeasures(
      measure("m-1", [["2027-01-11T00:00:00.000Z", 3]]),
    );
    const pages = [
      ...input.pages.filter((p) => p.slug !== "i"),
      problem("b"),
      impact("i", ["a", "b"]),
    ];
    const later = { ...done, completedAt: "2027-01-12T00:00:00.000Z" };
    expect(gapOf("a", { ...input, pages })).toBeUndefined();
    const steps = [...(input.steps ?? []), step("t", ["b"], later)];
    expect(gapOf("a", { ...input, pages, steps })).toBe("not-measured");
  });
});

describe("a chain without work", () => {
  const noWork = { ...accepted("d", "a"), noWork: true };

  test("it needs no model, no steps, and no impact page", () => {
    const chain = chainOf("a", {
      pages: [problem("a"), page("about-a", "note", ["a"])],
      decisions: [noWork],
    });
    expect(chain.gap).toBeNull();
    expect(chain.parts).toMatchObject({
      model: "not-needed",
      plan: "not-needed",
      impact: "not-needed",
    });
  });

  test("a step that is not done keeps it from being finished", () => {
    const input = { ...FINISHED, decisions: [noWork] };
    expect(gapOf("a", { ...input, steps: [step("s", ["a"])] })).toBe(
      "step-not-done",
    );
    expect(
      gapOf("a", { ...input, decisions: [{ ...noWork, status: "proposed" }] }),
    ).toBe("to-accept");
  });

  test("a step for a page that it shares is work for the other chain", () => {
    const input = {
      pages: [problem("a"), problem("b"), page("both", "note", ["a", "b"])],
      decisions: [noWork, accepted("e", "b")],
      chains: [needsModel("b", false)],
      steps: [step("s", ["b"], done), step("t", ["both"])],
    };
    expect(gapOf("a", input)).toBeUndefined();
    expect(gapOf("b", input)).toBe("step-not-done");
    // Without the other work, nobody else could finish the step.
    expect(
      gapOf("a", {
        ...input,
        decisions: [{ ...noWork, problems: ["a", "b"] }],
      }),
    ).toBe("step-not-done");
  });
});

describe("the steps of a chain", () => {
  const two = {
    pages: [
      problem("a"),
      problem("b"),
      page("about-a", "note", ["a"]),
      page("about-b", "note", ["b"]),
    ],
    decisions: [accepted("d", "a", "b")],
    chains: [needsModel("a", false), needsModel("b", false)],
  };
  const stepsIn = (slug: string, input: Input) =>
    chainOf(slug, input)
      .steps.map((s) => s.id)
      .sort();

  test("a step for two problems is in both", () => {
    const input = { ...two, steps: [step("s", ["a", "b"])] };
    expect(gapOf("a", input)).toBe("step-not-done");
    expect(gapOf("b", input)).toBe("step-not-done");
  });

  test("archived steps count, unless an iteration has them", () => {
    const archivedSteps = [step("s", ["a"], done)];
    expect(gapOf("a", { ...two, archivedSteps })).toBeUndefined();
    // An agent can save one without a status.
    const { status: _, ...unsaid } = step("s", ["a"]) as Record<
      string,
      unknown
    >;
    expect(gapOf("a", { ...two, archivedSteps: [unsaid] })).toBeUndefined();
    const moved = { ...done, inIteration: true };
    expect(
      gapOf("a", { ...two, archivedSteps: [step("s", ["a"], moved)] }),
    ).toBe("no-step");
    // A review can open such a step again. The pages that it was for are gone.
    expect(
      gapOf("a", { ...two, steps: [step("s", ["a"], { inIteration: true })] }),
    ).toBe("no-step");
  });

  test("two parallel reviews of one step are both in its chain", () => {
    const input = {
      ...two,
      steps: [
        step("s", ["a"], done),
        review("r1", ["s"], done),
        review("r2", ["s"]),
      ],
    };
    expect(stepsIn("a", input)).toEqual(["r1", "r2", "s"]);
    expect(chainOf("a", input).gap?.about).toBe("r2");
  });

  test("a review does not belong to earlier work that another one reviewed", () => {
    const input = {
      ...two,
      steps: [
        step("a1", ["a"], done),
        review("r1", ["a1"], done),
        step("b1", ["b"], { dependsOn: ["a1"] }),
        review("r2", ["b1"]),
      ],
    };
    expect(stepsIn("a", input)).toEqual(["a1", "r1"]);
    expect(gapOf("a", input)).toBeUndefined();
    expect(stepsIn("b", input)).toEqual(["b1", "r2"]);
    // Without its own review, nobody else would look at the first step.
    const [a1, , b1, r2] = input.steps;
    const unreviewed = { ...two, steps: [a1, b1, r2] as object[] };
    expect(stepsIn("a", unreviewed)).toEqual(["a1", "r2"]);
  });

  test("a review that names pages is only in their chains", () => {
    const steps = [
      step("a1", ["a"], done),
      step("b1", ["b"], done),
      review("r", ["a1", "b1"], { carriesOut: ["b"] }),
    ];
    expect(stepsIn("a", { ...two, steps })).toEqual(["a1"]);
    expect(stepsIn("b", { ...two, steps })).toEqual(["b1", "r"]);
  });

  test("a step for a discussion that nobody carries out by its problem counts", () => {
    const steps = [step("s", ["a"], done), step("t", ["about-a"])];
    expect(gapOf("a", { ...two, steps })).toBe("step-not-done");
  });

  test("a new problem with the slug of an archived one starts empty", () => {
    const input = {
      ...two,
      steps: [step("s", ["a", "b"], done), step("t", ["about-b"], done)],
      artifacts: {
        chains: [
          {
            problem: "a",
            pages: ["a", "about-a"],
            decisions: [{ id: "d", title: "d", verdict: "" }],
            steps: [{ id: "s", title: "s" }],
          },
        ],
        pageSteps: { "about-b": ["t"] },
      },
    };
    const chain = chainOf("a", { ...input, pages: [problem("a")] });
    expect(chain).toMatchObject({ steps: [], decisions: [], discussions: [] });
    // The other problem still has what it shared, but not the step of the archived page.
    expect(stepsIn("b", input)).toEqual(["s"]);
    expect(chainOf("b", input).decisions).toHaveLength(1);
  });
});

test("a model for one of the problems of a shared discussion closes only its gap", () => {
  const input = {
    pages: [
      problem("a"),
      problem("b"),
      page("both", "note", ["a", "b"]),
      model("m", ["both", "a"]),
    ],
    decisions: [accepted("d", "a", "b")],
    chains: [needsModel("a", true), needsModel("b", true)],
  };
  expect(gapOf("a", input)).toBe("no-step");
  expect(gapOf("b", input)).toBe("no-model");
  const pages = [...input.pages.slice(0, 3), model("m", ["both"])];
  expect(gapOf("b", { ...input, pages })).toBe("no-step");
});

describe("open questions", () => {
  const b = [problem("b"), page("about-b", "note", ["b"])];
  const both = {
    ...FINISHED,
    pages: [...FINISHED.pages, ...b],
    decisions: [accepted("d", "a", "b")],
    chains: [needsModel("a", true), needsModel("b", false)],
    steps: [step("s", ["a", "b"], done)],
  };
  const listed = (slug: string, input: Input) => {
    const state = stateOf(input);
    const found = state.pages.find((p) => p.slug === slug);
    return found ? openQuestionsOn(found, state).map((q) => q.id) : null;
  };
  const change = (slug: string, more: Partial<Page>) =>
    both.pages.map((p) => (p.slug === slug ? { ...p, ...more } : p));

  test("one that a page shows holds only the chain of this page", () => {
    for (const [slug, phase] of [
      ["a", "discover"],
      ["m", "model"],
    ] as const) {
      const input = {
        ...both,
        pages: change(slug, shows("q")),
        questions: [question("q", phase)],
      };
      expect(gapOf("a", input)).toBe("open-question");
      expect(gapOf("b", input)).toBeUndefined();
      if (slug === "a") {
        expect(listed("a", input)).toEqual(["q"]);
        expect(listed("b", input)).toEqual([]);
      }
    }
  });

  test("one that nobody placed holds every chain that lists it", () => {
    const input = { ...both, questions: [question("q", "discover")] };
    for (const slug of ["a", "b"]) {
      expect(gapOf(slug, input)).toBe("open-question");
      expect(listed(slug, input)).toEqual(["q"]);
    }
    // No page of these chains lists the questions of this phase.
    const other = { ...both, questions: [question("q", "plan")] };
    expect(gapOf("a", other)).toBeUndefined();
    // A placeholder in an example shows nothing.
    const body = "```\n[[hyperagentic:question:q]]\n```";
    expect(gapOf("b", { ...input, pages: change("a", { body }) })).toBe(
      "open-question",
    );
  });

  test("one from a grilling holds the chain, also after the grilling stopped", () => {
    const grilling = {
      id: "grill-about-a",
      page: "about-a",
      status: "stopped",
      rounds: [{ by: "interview", found: [], questions: ["q"] }],
    };
    const input = {
      ...both,
      questions: [question("q", "discuss")],
      grillings: [grilling],
    };
    expect(gapOf("a", input)).toBe("open-question");
    expect(gapOf("b", input)).toBeUndefined();
    const again = { ...grilling, rounds: [], earlierQuestions: ["q"] };
    expect(gapOf("a", { ...input, grillings: [again] })).toBe("open-question");
  });

  test("one on a shared discussion holds both chains", () => {
    const pages = [
      problem("a"),
      problem("b"),
      page("shared", "note", ["a", "b"], shows("q")),
    ];
    const input = { ...both, pages, questions: [question("q", "discuss")] };
    expect(gapOf("a", input)).toBe("open-question");
    expect(gapOf("b", input)).toBe("open-question");
  });

  test("one from the grilling of a deleted page counts as placed nowhere", () => {
    const input = {
      ...both,
      questions: [question("q", "discover")],
      grillings: [
        {
          id: "grill-gone",
          page: "gone",
          status: "stopped",
          rounds: [{ by: "interview", found: [], questions: ["q"] }],
        },
      ],
    };
    expect(gapOf("a", input)).toBe("open-question");
    expect(listed("b", input)).toEqual(["q"]);
  });

  test("a page without a chain lists its own questions and those of nobody", () => {
    const log = page("log", "decision-log", [], shows("own"));
    const input = {
      ...both,
      pages: [...change("about-a", shows("other")), log],
      questions: ["own", "other", "nobody"].map((id) =>
        question(id, "discuss"),
      ),
    };
    expect(listed("log", input)).toEqual(["own", "nobody"]);
  });

  describe("on a Tree Grilling page", () => {
    const tree = (body: string) =>
      page("tree", "tree-grilling", ["a"], { body });
    const input = (body: string, questions: readonly object[]) => ({
      ...both,
      pages: [...both.pages, tree(body)],
      questions,
    });
    const show = (state: Input) => {
      const { pages, ...rest } = stateOf(state);
      const props = {
        page: pages.find((p) => p.slug === "tree"),
        snapshot: { pages, ...rest } as unknown as ClientSnapshot,
        renderQuestions: (list: readonly { title: string }[]) =>
          list.map((q) => q.title).join("; "),
      };
      return renderToStaticMarkup(
        createElement(
          HyperagenticGrillingTreeBlock,
          props as unknown as BlockRenderProps,
        ),
      );
    };
    const branches = "- [frontier] **Storage**: Where does it go?";

    test("one without a placeholder holds the chain, and is shown", () => {
      const state = input(branches, [
        question("q", "discuss", "Which storage?"),
        question("r", "discuss", "Which color?"),
      ]);
      expect(gapOf("a", state)).toBe("open-question");
      expect(gapOf("b", state)).toBeUndefined();
      const html = show(state);
      expect(html).toContain("Which storage?");
      expect(html).toMatch(/in no branch.*Which color\?/s);
      expect(html).not.toMatch(/in no branch.*Which storage\?/s);
    });

    test("one with a placeholder is shown in any phase, also without a branch", () => {
      const state = input("[[hyperagentic:question:q]]", [
        question("q", "model", "Which shape?"),
        question("r", "model", "Which other?"),
      ]);
      expect(gapOf("a", state)).toBe("open-question");
      const html = show(state);
      expect(html).toContain("Which shape?");
      expect(html).not.toContain("Which other?");
    });
  });
});

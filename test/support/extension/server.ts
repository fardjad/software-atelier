/** An extension that uses every part of the interface. The tests and `check:binary` load it. */
import type { PlaybookServerContext } from "software-atelier";
import type { Atelier } from "software-atelier/application";
import type {
  ModelKeySupplier,
  Operation,
  PlaybookBundle,
  PlaybookPhase,
} from "software-atelier/model";

const phase = (id: string, order: number): PlaybookPhase => ({
  id,
  label: id,
  shortLabel: id,
  order,
  defaultEnabled: true,
  cover: { goal: "", instructions: "", outcomes: [] },
  completionCriteria: [],
});

const approve: Operation = {
  name: "approve-review",
  description: "Approves a review.",
  input: { type: "object" },
  output: { type: "object" },
  run: async () => ({ checked: ["The review is there"], conflicts: [] }),
};

export const playbookBundle: PlaybookBundle = {
  manifest: {
    id: "reviews",
    name: "Reviews",
    description: "",
    version: "1.0.0",
    phases: [phase("open", 1), phase("closed", 2)],
    templates: [
      {
        id: "review",
        label: "Review",
        description: "",
        defaultPhase: "open",
        defaultSlug: "review",
        defaultOrder: 1,
        defaultTitle: "Review",
        defaultSummary: "",
        guidance: "",
        initialBody:
          "[[reviews:reviewer:sam]]\n\n[[reviews:block:review-status]]",
        autoScaffold: true,
        blocks: ["markdown-sections", "review-status"],
        actions: [
          {
            id: "check",
            label: "Check it",
            signalAction: "check-review",
            prompt: "Check this review.",
          },
        ],
        capabilities: { editableMarkdown: true, sectionComments: true },
      },
    ],
  },
  collections: [
    {
      id: "reviewers",
      label: "Reviewers",
      cardinality: "list",
      validate: (data) => data as Record<string, unknown>,
      summarize: (_data, id) => ({ title: id, searchText: "" }),
    },
  ],
  validators: [
    ({ pages }) =>
      pages
        .filter((p) => p.body.includes("TODO"))
        .map((p) => ({
          severity: "warning",
          category: "page",
          code: "unfinished-review",
          artifactId: `page:${p.slug}`,
          location: p.slug,
          message: "This review is not finished.",
        })),
  ],
  operations: [approve],
  roles: {
    roles: [
      {
        id: "moderator",
        name: "Moderator",
        work: "Checks reviews.",
        systemInstructions: "Check the review.",
        editsProjectFiles: false,
      },
    ],
    auto: { "check-review": "moderator" },
  },
};

export const modelKeys: ModelKeySupplier = {
  getKey: async () => ({ key: "sk-from-extension" }),
};

export function registerRoutes({
  router,
  atelier,
}: PlaybookServerContext): void {
  const workspace: Pick<Atelier, "getSnapshot" | "upsertRecord"> = atelier;
  router.post("/reviewer/:id", async (c) => {
    const { initiative } = await workspace.getSnapshot();
    const saved = await workspace.upsertRecord(
      "reviewers",
      { initiative: initiative.id },
      c.req.param("id"),
    );
    return c.json(saved.data, 201);
  });
}

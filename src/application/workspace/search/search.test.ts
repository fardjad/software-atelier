import { expect, test } from "bun:test";
import { Search } from "./search.ts";

test("a record is found by the text that its Playbook gives for it, and shown with that title", async () => {
  const data = { name: "Support tickets", goal: "At most five", draft: "Ten" };
  const search = new Search({
    content: {
      snapshot: async () => ({
        initiative: { id: "payments" },
        playbook: { id: "own" },
        pages: [],
        records: {
          goals: [{ id: "g1", collection: "goals", data, updatedAt: "" }],
        },
        drift: { edges: [] },
        comments: [],
        iterations: [],
      }),
    },
    playbooks: {
      activeCollections: (playbook) =>
        playbook === "own"
          ? [
              {
                id: "goals",
                label: "Goals",
                cardinality: "list",
                validate: () => data,
                summarize: () => ({ title: data.name, searchText: data.goal }),
              },
            ]
          : [],
    },
  });
  for (const query of ["tickets", "five"]) {
    expect((await search.search(query)).hits).toMatchObject([
      { kind: "record", artifactSection: "goals", title: data.name },
    ]);
  }
  expect((await search.search("ten")).hits).toEqual([]);
});

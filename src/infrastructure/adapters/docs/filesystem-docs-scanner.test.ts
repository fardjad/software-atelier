import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import {
  temporaryFolder,
  testDisk,
} from "../../../../test/support/memory-disk.ts";
import { scanDocsExplorer } from "./filesystem-docs-scanner.ts";

test("the docs next to a workspace become a tree, without what is hidden", async () => {
  const project = await temporaryFolder();
  const files = {
    "README.md": "# Start here\n",
    "guides/readme.md": "---\ntitle: All guides\n---\n",
    "guides/first-steps.md": "No heading.\n",
    "guides/b.md":
      "---\ntags: [setup, 3]\nsearch: { exclude: true }\n---\n# Second\n## Part\n",
    "images/logo.png": "",
    ".drafts/idea.md": "# Hidden\n",
    "node_modules/x/README.md": "# Package\n",
  };
  for (const [path, text] of Object.entries(files)) {
    const file = join(project, "docs", path);
    await testDisk.makeFolder(dirname(file));
    await testDisk.write(file, text);
  }
  const { configured, tree, documents } = scanDocsExplorer(
    join(project, ".atelier"),
    { disk: testDisk },
  );
  expect(configured).toBe(true);
  expect(tree).toEqual([
    {
      kind: "file",
      name: "README.md",
      path: "README.md",
      title: "Start here",
    },
    {
      kind: "dir",
      name: "guides",
      label: "All guides",
      path: "guides",
      indexDocPath: "guides/readme.md",
      children: [
        { kind: "file", name: "b.md", path: "guides/b.md", title: "Second" },
        {
          kind: "file",
          name: "first-steps.md",
          path: "guides/first-steps.md",
          title: "First steps",
        },
      ],
    },
  ]);
  expect(documents.find((d) => d.path === "guides/b.md")).toMatchObject({
    tags: ["setup"],
    excludeFromSearch: true,
    headings: [{ text: "Second" }, { text: "Part" }],
  });
});

test("a project without docs has none", async () => {
  const workspace = join(await temporaryFolder(), ".atelier");
  expect(scanDocsExplorer(workspace, { disk: testDisk })).toMatchObject({
    configured: false,
    documents: [],
  });
});

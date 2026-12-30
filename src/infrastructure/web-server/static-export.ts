import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClient } from "../adapters/build-client.ts";
import { scanDocsExplorer } from "../adapters/docs/filesystem-docs-scanner.ts";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import { buildStandaloneExtensions } from "../adapters/extensions/standalone-extension-builder.ts";
import { discoverWorkspaceExtensions } from "../adapters/extensions/workspace-extensions.ts";
import { hasClient, prebuiltAssetsDir } from "../adapters/prebuilt-client.ts";
import type { ExportedFile } from "../protocol/export.ts";
import type { UseCases } from "../shared/atelier.ts";

type Files = Partial<Record<ExportedFile, string>>;

/**
 * The files of the browser, with the code of the extensions. It fails if that cannot be built,
 * because the website would then miss parts without saying so.
 */
async function buildAssets(workspaceDir: string): Promise<Files> {
  const files: Files = {};
  const embedded = getEmbeddedAssets();
  if (embedded) {
    const text = (content: string | Blob) => new Response(content).text();
    files["assets/client.js"] = await text(embedded.clientJs);
    files["assets/client.js.map"] = await text(embedded.clientSourceMap);
    files["assets/styles.css"] = await text(embedded.stylesCss);
    const extensions = await buildStandaloneExtensions({
      workspaceDir,
      tailwindThemeCss: embedded.tailwindThemeCss,
      tailwindUtilitiesCss: embedded.tailwindUtilitiesCss,
      production: true,
    });
    if (extensions?.js) files["assets/extensions.js"] = extensions.js;
    if (extensions?.css) files["assets/extensions.css"] = extensions.css;
    return files;
  }

  const copyFrom = async (dir: string) => {
    for (const name of ["client.js", "client.js.map", "styles.css"] as const) {
      const path = join(dir, name);
      if (existsSync(path))
        files[`assets/${name}`] = await Bun.file(path).text();
    }
  };
  const { clientModules } = discoverWorkspaceExtensions(workspaceDir);
  if (clientModules.length === 0 && hasClient(prebuiltAssetsDir)) {
    await copyFrom(prebuiltAssetsDir);
  } else {
    const dir = await mkdtemp(join(tmpdir(), "atelier-export-"));
    try {
      await buildClient({ workspaceDir, outDir: dir, production: true });
      await copyFrom(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  // The code of the extensions is in client.js then.
  return files;
}

/**
 * The files of a website that shows the initiative and cannot change it. It writes only to a
 * temporary folder of its own.
 */
export async function buildStaticSite(options: {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
}): Promise<Files> {
  const { useCases, workspaceDir } = options;
  const live = await useCases.readSnapshot.getSnapshot();
  const { validation } = live;
  const issues = validation.issues.filter(
    (issue) => issue.foundBy !== "core" || issue.code !== "unfinished-change",
  );
  const snapshot = {
    ...live,
    validation: {
      ...validation,
      issues,
      summary: {
        ...validation.summary,
        warningCount: issues.filter((issue) => issue.severity === "warning")
          .length,
      },
    },
  };
  const files = await buildAssets(workspaceDir);
  const data = JSON.stringify({
    readOnly: true,
    snapshot,
    docs: scanDocsExplorer(workspaceDir),
  }).replaceAll("<", "\\u003c");

  files["index.html"] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="A read-only Software Atelier workspace with project pages, records, and past iterations." />
    <title>${Bun.escapeHTML(snapshot.initiative.title)} — Software Atelier</title>
    <link rel="stylesheet" href="./assets/styles.css" />
    ${files["assets/extensions.css"] ? '<link rel="stylesheet" href="./assets/extensions.css" />' : ""}
    <script>window.__ATELIER_STATIC__ = ${data};</script>
  </head>
  <body${files["assets/extensions.js"] ? ' data-extensions-url="./assets/extensions.js"' : ""}>
    <div id="root"></div>
    <script type="module" src="./assets/client.js"></script>
  </body>
</html>
`;
  return files;
}

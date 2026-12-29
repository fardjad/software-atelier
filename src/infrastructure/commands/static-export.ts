import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AtelierService } from "../../application/atelier-service.ts";
import { buildClient } from "../adapters/build-client.ts";
import { scanDocsExplorer } from "../adapters/docs/filesystem-docs-scanner.ts";
import { getEmbeddedAssets } from "../adapters/embedded-assets.ts";
import { buildStandaloneExtensions } from "../adapters/extensions/standalone-extension-builder.ts";
import { discoverWorkspaceExtensions } from "../adapters/extensions/workspace-extensions.ts";
import { hasClient, prebuiltAssetsDir } from "../adapters/prebuilt-client.ts";

/**
 * Writes the files of the browser to `assets/`, with the code of the extensions. It fails if that
 * cannot be built, because the website would then miss parts without saying so.
 */
async function writeAssets(
  workspaceDir: string,
  assetsDir: string,
): Promise<{ readonly js: boolean; readonly css: boolean }> {
  const write = (name: string, content: string | Blob) =>
    Bun.write(join(assetsDir, name), content);

  const embedded = getEmbeddedAssets();
  if (embedded) {
    await write("client.js", embedded.clientJs);
    await write("client.js.map", embedded.clientSourceMap);
    await write("styles.css", embedded.stylesCss);
    const extensions = await buildStandaloneExtensions({
      workspaceDir,
      tailwindThemeCss: embedded.tailwindThemeCss,
      tailwindUtilitiesCss: embedded.tailwindUtilitiesCss,
      production: true,
    });
    if (extensions?.js) await write("extensions.js", extensions.js);
    if (extensions?.css) await write("extensions.css", extensions.css);
    return { js: Boolean(extensions?.js), css: Boolean(extensions?.css) };
  }

  const copyFrom = async (dir: string) => {
    for (const name of ["client.js", "client.js.map", "styles.css"]) {
      const path = join(dir, name);
      if (existsSync(path)) await write(name, Bun.file(path));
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
  return { js: false, css: false };
}

/** Writes a website that shows the initiative and cannot change it. */
export async function exportStaticSite(options: {
  readonly service: AtelierService;
  readonly workspaceDir: string;
  readonly outDir: string;
}): Promise<void> {
  const { service, workspaceDir, outDir } = options;
  const live = await service.getSnapshot();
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
  const extensions = await writeAssets(workspaceDir, join(outDir, "assets"));
  const data = JSON.stringify({
    readOnly: true,
    snapshot,
    docs: scanDocsExplorer(workspaceDir),
  }).replaceAll("<", "\\u003c");

  await Bun.write(
    join(outDir, "index.html"),
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="A read-only Software Atelier workspace for exploring project plans, decisions, and progress." />
    <title>${Bun.escapeHTML(snapshot.initiative.title)} — Software Atelier</title>
    <link rel="stylesheet" href="./assets/styles.css" />
    ${extensions.css ? '<link rel="stylesheet" href="./assets/extensions.css" />' : ""}
    <script>window.__ATELIER_STATIC__ = ${data};</script>
  </head>
  <body${extensions.js ? ' data-extensions-url="./assets/extensions.js"' : ""}>
    <div id="root"></div>
    <script type="module" src="./assets/client.js"></script>
  </body>
</html>
`,
  );
}

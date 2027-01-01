import type { Signal } from "../../model/index.ts";
import { scanDocsExplorer } from "../adapters/docs/filesystem-docs-scanner.ts";
import { buildExtensions } from "../adapters/extensions/browser-bundle.ts";
import type { ExportedFile } from "../protocol/export.ts";
import type { UseCases } from "../shared/atelier.ts";
import {
  type ExtensionApprovals,
  extensionApprovals,
} from "../shared/extension-approvals.ts";
import type { Machine } from "../shared/machine.ts";
import { clientFiles } from "./client-assets.ts";

type Files = Partial<Record<ExportedFile, string>>;

/**
 * The files of the browser, with the code of the extensions that somebody allowed. It fails if
 * that cannot be built, because the website would then miss parts without saying so.
 */
async function buildAssets(
  workspaceDir: string,
  approvals: ExtensionApprovals,
  machine?: Pick<Machine, "clientDir" | "disk">,
): Promise<Files> {
  const own = await clientFiles(true, machine);
  const extensions = await buildExtensions({
    workspaceDir,
    approvals,
    clientJs: own["client.js"] ?? "",
    production: true,
  });
  return {
    ...Object.fromEntries(
      Object.entries(own).map(([name, text]) => [`assets/${name}`, text]),
    ),
    ...(extensions && {
      "assets/extensions.js": extensions.js,
      "assets/extensions.css": extensions.css,
    }),
  };
}

/**
 * Names on pages, records, and comments are in the files that people share anyway. Who sent and did
 * a task is only on this machine, so it does not go out.
 */
const withoutPeople = (signal: Signal): Signal => ({
  ...signal,
  tasks: signal.tasks.map(
    ({ sender: _sent, claimedBy: _has, finishedBy: _did, ...task }) => task,
  ),
});

/**
 * The files of a website that shows the initiative and cannot change it. It writes only to a
 * temporary folder of its own.
 */
export async function buildStaticSite(options: {
  readonly useCases: UseCases;
  readonly workspaceDir: string;
  /** What is allowed on this machine, unless the web app was started with something else. */
  readonly approvals?: ExtensionApprovals;
  /** Where the files are, if they are not on the disk of this machine. */
  readonly machine?: Pick<Machine, "clientDir" | "disk"> | undefined;
}): Promise<Files> {
  const {
    useCases,
    workspaceDir,
    machine,
    approvals = extensionApprovals(workspaceDir),
  } = options;
  const live = await useCases.readSnapshot.getSnapshot();
  const { validation, signals } = live;
  const issues = validation.issues.filter(
    (issue) => issue.foundBy !== "core" || issue.code !== "unfinished-change",
  );
  const snapshot = {
    ...live,
    signals: signals.map(withoutPeople),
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
  const files = await buildAssets(workspaceDir, approvals, machine);
  const data = JSON.stringify({
    readOnly: true,
    snapshot,
    docs: scanDocsExplorer(workspaceDir, { disk: machine?.disk }),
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

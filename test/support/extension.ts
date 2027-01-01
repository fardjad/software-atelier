import { join } from "node:path";
import type { ClientSnapshot, PlaybookScreens } from "../../src/client.ts";
import { testDisk } from "./memory-disk.ts";

/** Copies files of this folder to an extension of a workspace. */
export async function copyExtension(
  workspaceDir: string,
  [from, to]: readonly [from: string, to: string],
  names: readonly string[],
): Promise<void> {
  const folder = join(workspaceDir, "extensions", to);
  await testDisk.makeFolder(folder);
  for (const name of names) {
    const text = await Bun.file(join(import.meta.dir, from, name)).text();
    await testDisk.write(join(folder, name), text);
  }
}

/** Copies the extension in `extension/` to a workspace. The folder has another name than the id, so that a mix-up of the two is found. */
export const writeExtension = (workspaceDir: string): Promise<void> =>
  copyExtension(
    workspaceDir,
    ["extension", "review-folder"],
    ["server.ts", "client.tsx"],
  );

/** Copies the Playbook of the guide to a workspace. */
export const writeExamplePlaybook = (workspaceDir: string): Promise<void> =>
  copyExtension(
    workspaceDir,
    ["example-playbook", "meeting-notes"],
    ["playbook.yaml", "client.tsx"],
  );

/** The three screens of a Playbook that is registered in this process. A missing one is null. */
export async function showScreens(
  snapshot: ClientSnapshot,
  playbookId = snapshot.playbook.id,
): Promise<Record<keyof PlaybookScreens, string | null>> {
  const { resolvePlaybookViews } = await import("../../src/client.ts");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { playbook, pages, impact } = snapshot;
  const phase = playbook.phases[0];
  const views = resolvePlaybookViews(playbookId) ?? {};
  const show = <P extends object>(
    screen: ((props: P) => React.ReactNode) | undefined,
    props: object,
  ) =>
    screen
      ? renderToStaticMarkup(
          createElement(screen, { snapshot, ...props } as unknown as P),
        )
      : null;
  return {
    initiativeHome: show(views.initiativeHome, {}),
    phaseCover: show(views.phaseCover, { phase, pages }),
    impactView: show(views.impactView, { report: impact }),
  };
}

/**
 * Runs the code that the browser gets for the extension, and shows a page with it. It fails if
 * the extension uses something that the browser does not have.
 */
export async function showWithExtension(
  code: string,
  dir: string,
): Promise<{ readonly page: string; readonly views: readonly string[] }> {
  const client = await import("../../src/client.ts");
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  Reflect.set(globalThis, "__ATELIER_RUNTIME__", {
    React,
    jsxRuntime: await import("react/jsx-runtime"),
    atelierClient: client,
    atelierModel: await import("../../src/model/index.ts"),
  });
  const path = join(dir, "extensions.js");
  await Bun.write(path, code);
  // The code is only known now.
  await import(path);
  const Status = client.resolveBlock("reviews", "review-status");
  return {
    page: renderToStaticMarkup(
      React.createElement(client.MarkdownViewer, {
        content: "[[reviews:reviewer:sam]]\n\n[[reviews:block:review-status]]",
        renderBlock: (name, playbook) =>
          Status && playbook === "reviews" && name === "review-status"
            ? React.createElement(Status, {
                page: { slug: "review" },
              } as never)
            : null,
      }),
    ),
    views: client.listSidebarViews().map((v) => v.label),
  };
}

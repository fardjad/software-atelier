import { join } from "node:path";

/** Copies the extension in `extension/` to a workspace. The folder has another name than the id, so that a mix-up of the two is found. */
export async function writeExtension(workspaceDir: string): Promise<void> {
  const folder = join(workspaceDir, "extensions", "review-folder");
  for (const name of ["server.ts", "client.tsx"]) {
    const file = Bun.file(join(import.meta.dir, "extension", name));
    await Bun.write(join(folder, name), file);
  }
}

/**
 * Runs the code that the browser gets for the extension, and shows a page with it. It fails if
 * the extension uses something that the browser does not have.
 */
export async function showWithExtension(
  code: string,
  dir: string,
): Promise<{ readonly page: string; readonly views: readonly string[] }> {
  const client = await import("../client.ts");
  const React = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  Reflect.set(globalThis, "__ATELIER_RUNTIME__", {
    React,
    jsxRuntime: await import("react/jsx-runtime"),
    atelierClient: client,
    atelierModel: await import("../model/index.ts"),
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

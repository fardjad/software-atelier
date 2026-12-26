# Extend Atelier

Atelier supports two equal-privilege extension paths built on the same `PlaybookBundle` and client registry contracts used by the Embedded Hyperagentic Playbook:

1. Project-local extensions under `.atelier/extensions/<namespace>/`
2. Packaged npm Playbooks or Extensions depending on `software-atelier`

## Unified project-local layout

Templates always belong to a Playbook or Extension. Standalone `.atelier/templates/` and `.atelier/playbooks/` folders are not used.

```text
.atelier/extensions/<namespace>/
├── playbook.yaml        # Optional: defines a new Playbook or extends an existing playbookId
├── templates/*.yaml     # Optional: split template definitions owned by this Playbook or Extension
├── server.ts            # Optional: scoped Hono routes mounted strictly at /api/ext/<namespace>/*
└── client.tsx           # Optional: UI blocks, inline embeds, sidebar views, and top-level views
```

## Namespaced server routes (`server.ts`)

Core never exposes the root Hono `app` or raw workspace filesystem paths to Playbooks or Extensions. Instead, Core creates an isolated Hono sub-router (`ctx.router`), validates `<namespace>` against `/^[a-z0-9][a-z0-9-]*$/`, rejects duplicate namespaces at boot, and mounts the router strictly at `/api/ext/<namespace>/`.

`PlaybookServerContext` provides `{ router, namespace, basePath, service, events }`:

```ts
import type { PlaybookServerContext } from "software-atelier";

export function registerRoutes({
  router,
  namespace,
  service,
}: PlaybookServerContext): void {
  router.get("/summary", async (c) => {
    const snap = await service.getSnapshot();
    return c.json({
      namespace,
      title: snap.config.title,
      pages: snap.pages.length,
    });
  });
}
```

## Client blocks, embeds, views, and hooks (`client.tsx`)

Export a `WorkspaceClientExtension` registering any combination of:

- `blocks`: custom document blocks referenced by template `blocks[]`
- `inlineEmbeds`: custom Markdown embeds matching `[[<kind>:<id>]]`
- `sidebarViews`: collection or artifact views, either top-level or nested under a specific phase via `phase` and optional `phaseBadgeCount`
- `views` (`PlaybookViewsSpec`): `initiativeHome`, `phaseCover`, `impactView`, `archiveStageExtras`, right-click outline `contextActions`, and custom `AgentActivityBar` `formatSignalLabel`

Use `extensionApiUrl(namespace, path)` to call scoped backend routes, and attach `data-atelier-target="<kind>:<id>"` on custom rendered cards or SVG elements so Core's comment spotlight highlights them automatically.

```tsx
import {
  type CustomBlockRenderProps,
  extensionApiUrl,
  type WorkspaceClientExtension,
} from "software-atelier/client";

function SummaryBlock({ page }: CustomBlockRenderProps) {
  return (
    <div
      className="at-surface border p-3"
      data-atelier-target={`summary:${page.slug}`}
    >
      {page.title}
    </div>
  );
}

const extension: WorkspaceClientExtension = {
  blocks: {
    "custom-summary": SummaryBlock,
  },
  views: {
    formatSignalLabel: (sig) =>
      sig.items[0]?.action === "custom-run" ? "Running custom check" : null,
  },
};

export default extension;
```

Both Bun/npm installs and the standalone compiled binary load client extensions through the same `globalThis.__ATELIER_RUNTIME__` bridge, which provides `react`, `react/jsx-runtime`, `software-atelier/client`, and `software-atelier/model`.

While `atelier serve` is running, saving a file in `extensions/` rebuilds the client and reloads open browser tabs. If the build fails, the error is printed in the terminal and the last working version stays in place. Restart the server after changing `server.ts`.

## Package entrypoints

| Import path                  | Purpose                                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `software-atelier`           | `AtelierService`, `PlaybookRegistry`, `startAtelierServer`, `createAtelierAppWithExtensions`, `runCli`, repositories, and `PlaybookServerContext`                                                        |
| `software-atelier/client`    | `registerPlaybookClient`, `registerBlocks`, `registerInlineEmbed`, `registerSidebarViews`, `registerPlaybookViews`, `extensionApiUrl`, `MarkdownViewer`, `ImpactReportView`, `HoverTip`, and API helpers |
| `software-atelier/model`     | Methodology-agnostic Core domain types, `PlaybookBundle` contract, and drift, search, validation, migration, and Markdown patch engines                                                                  |
| `software-atelier/playbooks` | Embedded `HYPERAGENTIC_PLAYBOOK_BUNDLE` and templates                                                                                                                                                    |
| `software-atelier/cli`       | `runCli(argv, { playbooks })` Core CLI entrypoint (the default executable composition root lives in `src/bin.ts`)                                                                                        |
| `software-atelier/skill`     | Raw `SKILL.md` file                                                                                                                                                                                      |

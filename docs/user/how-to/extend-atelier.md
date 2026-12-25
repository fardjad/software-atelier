# Extend Atelier

Atelier supports two extension paths depending on whether you are customizing a single repository or shipping a reusable package.

## Option 1: Workspace-local extensions

Keep Atelier core project-agnostic and place repository-specific blocks and HTTP endpoints under `<workspace>/extensions/<name>/`.

> **Note:** Workspace client extensions work in both the Bun/npm package and the standalone compiled binary (which includes a runtime bridge for `react` and `software-atelier/client` plus a pure-JS Tailwind v4 compiler). If your extension imports additional third-party npm packages, install them in your repository's `node_modules` or use the Bun/npm installation.

### Custom server routes (`server.ts`)

Export `registerRoutes` to mount Hono endpoints onto the Atelier server:

```ts
import type { WorkspaceServerExtensionContext } from "software-atelier";

export function registerRoutes({
  app,
  service,
}: WorkspaceServerExtensionContext): void {
  app.get("/api/ext/summary", async (c) => {
    const snap = await service.getSnapshot();
    return c.json({ title: snap.config.title, pages: snap.pages.length });
  });
}
```

### Custom UI blocks (`client.tsx`)

Export a `blocks` map of block IDs to React renderers:

```tsx
import type { CustomBlockRenderProps } from "software-atelier/client";

function SummaryBlock({ page }: CustomBlockRenderProps) {
  return <div className="at-surface border p-3">{page.title}</div>;
}

export const blocks = {
  "custom-summary": SummaryBlock,
};
```

Reference `"custom-summary"` inside `blocks: [...]` of a template YAML file under `<workspace>/templates/*.yaml`. The position relative to `"markdown-sections"` controls whether the block renders above or below the document body.

## Option 2: Build an npm package on top of Atelier

Install `software-atelier` as a dependency to embed the service, server, persistence adapters, playbooks, or CLI in your own package:

```bash
bun add software-atelier
```

### Package entrypoints

| Import path                  | Purpose                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `software-atelier`           | `AtelierService`, `startAtelierServer`, `createAtelierApp`, `runCli`, `buildClient`, repositories, validators, and types |
| `software-atelier/client`    | `registerCustomBlocks`, `CustomBlockRenderer`, `MarkdownViewer`, and client API helpers                                  |
| `software-atelier/model`     | Pure domain types and invariants (pages, decisions, diagrams, plans, signals, drift)                                     |
| `software-atelier/playbooks` | Built-in playbooks and document templates                                                                                |
| `software-atelier/cli`       | `runCli(argv)` entrypoint for wrapping or subcommanding the CLI                                                          |
| `software-atelier/skill`     | Raw `SKILL.md` file                                                                                                      |

### Example: custom server wrapper

```ts
import {
  AtelierService,
  FilesystemWorkspaceRepository,
  InMemoryEventBus,
  MermaidDiagramValidator,
  startAtelierServer,
} from "software-atelier";

const workspaceDir = ".atelier";
const events = new InMemoryEventBus();
const service = new AtelierService(
  new FilesystemWorkspaceRepository(workspaceDir),
  events,
  new MermaidDiagramValidator(),
);

const { server } = await startAtelierServer({
  service,
  events,
  workspaceDir,
  port: 4173,
  selfDev: false,
});

console.log(`Running on http://localhost:${server.port}`);
```

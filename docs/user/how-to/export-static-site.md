# Export a static site

Export any `.atelier/` workspace to a self-contained, read-only HTML site that works from a subpath such as GitHub Pages.

## Export locally

```bash
atelier export-static --workspace .atelier --out dist/pages
```

The command writes:

- `index.html` and `404.html` (identical SPA entrypoints configured with `window.__ATELIER_STATIC__`)
- `.nojekyll` (prevents GitHub Pages from stripping paths or running Jekyll)
- `assets/client.js` and `assets/styles.css` (minified production bundle)
- `snapshots/<initiative-id>.json`, `<initiative-id>.validation.json`, and `<initiative-id>.codebase-explorer.json` for every initiative in the workspace

All asset and snapshot URLs are relative (`./assets/...`, `./snapshots/...`), and static navigation stores the active route in query parameters (`?initiative=...&route=...`), so the bundle works under any repository subpath.

## Publish with GitHub Pages

1. In your GitHub repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Add a workflow that installs Bun, runs `atelier export-static --workspace .atelier --out dist/pages`, and deploys `dist/pages` with `actions/upload-pages-artifact` and `actions/deploy-pages`.

See this repository's [`.github/workflows/pages.yml`](../../../.github/workflows/pages.yml) for a working example.

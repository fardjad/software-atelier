# Export a static site

Export any `.atelier/` workspace to a self-contained, read-only HTML site that works from a subpath such as GitHub Pages.

## Export locally

```bash
atelier export-static --workspace .atelier --out dist/pages
```

The command writes:

- `index.html` (SPA entrypoint with the snapshot of the open initiative and repo `docs/` index embedded inline as `window.__ATELIER_STATIC__`)
- `assets/client.js` and `assets/styles.css` (minified production bundle)
- `assets/extensions.js` and `assets/extensions.css` (included when workspace extensions are compiled into a standalone export)

All asset URLs are relative (`./assets/...`), and static navigation stores the active route in query parameters (`?initiative=...&route=...`), so the bundle works under any repository subpath without server-side routing.

## Publish with GitHub Pages

1. In your GitHub repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Add a workflow that installs Bun, runs `atelier export-static --workspace .atelier --out dist/pages`, and deploys `dist/pages` with `actions/upload-pages-artifact` and `actions/deploy-pages`.

See this repository's [`.github/workflows/pages.yml`](../../../.github/workflows/pages.yml) for a working example.

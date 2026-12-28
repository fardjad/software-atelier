# Export a static site

Export any `.atelier/` workspace to a self-contained, read-only HTML site that works from a subpath such as GitHub Pages.

## Export locally

```bash
atelier export --workspace .atelier --out dist/pages
```

The command writes:

- `index.html` (SPA entrypoint with the snapshot of the open initiative and repo `docs/` index embedded inline as `window.__ATELIER_STATIC__`)
- `assets/client.js` and `assets/styles.css` (the code for the browser, with that of your extensions)
- `assets/extensions.js` and `assets/extensions.css` (only from the standalone program, if the workspace has extensions)

If the code of an extension cannot be built, the command stops with the reason.

All asset URLs are relative (`./assets/...`), so the site works in any subfolder. An address in it has the same form as in the web app, but in a parameter, because a static server only knows real files. For example, `/initiatives/billing/pages/goals#scope` is `?route=/initiatives/billing/pages/goals#scope`. Links between pages work in both.

## Publish with GitHub Pages

1. In your GitHub repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Add a workflow that installs Bun, runs `atelier export --workspace .atelier --out dist/pages`, and deploys `dist/pages` with `actions/upload-pages-artifact` and `actions/deploy-pages`.

See this repository's [`.github/workflows/pages.yml`](../../../.github/workflows/pages.yml) for a working example.

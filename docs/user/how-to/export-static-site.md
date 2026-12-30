# Export a static site

You can export an initiative as a website, for example to show it to people who do not use Atelier. The website has everything in the initiative, but nobody can change anything or send signals there.

Before you publish it, check that it contains nothing private. It includes all pages, records, comments, and iterations, and the documentation in the `docs/` folder of the project.

## Export

```bash
atelier export --out dist/pages
```

The web app of the workspace has to run, so start `atelier serve` first. The command gets the website from it, and writes it to the folder of `--out`, relative to where you run the command. This exports the open initiative. Add `--initiative <id>` for another one. The command writes:

- `index.html`, with the content of the initiative
- `assets/client.js` and `assets/styles.css`, the code for the browser with that of your extensions
- `assets/extensions.js` and `assets/extensions.css`, only from the standalone program and if the workspace has extensions

If the code of an extension cannot be built, the command stops with the reason.

The website works in any folder of a server, because it loads its files with relative addresses. An address in it has the same form as in the web app, but in a parameter, because a simple web server only knows real files. For example, `/initiatives/billing/pages/goals#scope` is `?route=/initiatives/billing/pages/goals#scope`. Links between pages work in both.

## Publish with GitHub Pages

1. In your GitHub repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Add a workflow that installs Bun, runs the script below, and publishes `dist/pages` with `actions/upload-pages-artifact` and `actions/deploy-pages`.

Nobody runs a web app in CI, so the script starts one on a free port, exports, and stops it:

```bash
bun add --global software-atelier
atelier serve --workspace .atelier --port 0 &
web=$!
trap 'kill "$web"' EXIT
until [ -f .atelier/.local/web-app.json ]; do kill -0 "$web"; sleep 1; done
atelier export --workspace .atelier --out dist/pages
```

[The workflow of this repository](https://github.com/fardjad/software-atelier/blob/main/.github/workflows/pages.yml) is an example. It uses the source of Atelier, with `bun run export:pages`, which runs [`scripts/export-pages.ts`](../../../scripts/export-pages.ts). That script also works where a web app of the workspace runs already: it exports with that one, and leaves it running.

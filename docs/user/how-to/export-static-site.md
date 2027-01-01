# Export a static site

You can export an initiative as a website, for example to show it to people who do not use Atelier. The website has everything in the initiative, but nobody can change anything or send signals there.

Before you publish it, check that it contains nothing private. It includes all pages, records, comments, and iterations, and the documentation in the `docs/` folder of the project. The names of the people who wrote and decided something are in it too, as they are in the files of the workspace. Who sent a task to an agent and whose agent did it is only saved on your machine, and is left out.

## Export

```bash
atelier export --out dist/pages
```

The web app of the workspace has to run, so start `atelier serve` first. The command needs a key that may read the initiative. If you have none yet, it says how to get one. It gets the website from the web app, and writes it to the folder of `--out`, relative to where you run the command. This exports the open initiative. Add `--initiative <id>` for another one. The command writes:

- `index.html`, with the content of the initiative
- `assets/client.js` and `assets/styles.css`, the code for the browser
- `assets/extensions.js` and `assets/extensions.css`, if the workspace has extensions with code for the browser that you [allowed](extend-atelier.md#allow-an-extension)

If an extension still waits until you allow it, its views and blocks are missing from the website, and the command names it. If the code of an allowed one cannot be built, the command stops with the reason.

The website works in any folder of a server, because it loads its files with relative addresses. An address in it has the same form as in the web app, but in a parameter, because a simple web server only knows real files. For example, `/initiatives/billing/pages/goals#scope` is `?route=/initiatives/billing/pages/goals#scope`. Links between pages work in both.

## Publish with GitHub Pages

1. In your GitHub repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Add a workflow that installs Bun, runs the script below, and publishes `dist/pages` with `actions/upload-pages-artifact` and `actions/deploy-pages`.

In CI, nobody runs a web app and nobody can sign in, so `serve --export` writes the website itself and stops:

```bash
bun add --global software-atelier
atelier serve --export dist/pages --workspace .atelier
```

It needs no key, and it only reads the workspace, so you can also use it on your own machine while a web app runs. It exports the open initiative. In a fresh clone no initiative is open yet, so with several of them, add `--initiative <id>`.

If the workspace has extensions, nobody has allowed them on the machine of CI, so the command stops and names them. Add `--allow-extensions` to run them for this one export. Their code then runs with everything that the job can reach, such as its secrets, so only do that for branches whose changes somebody reviewed.

[The workflow of this repository](https://github.com/fardjad/software-atelier/blob/main/.github/workflows/pages.yml) is an example. It uses the source of Atelier, with `bun run export:pages`, which runs [`scripts/export-pages.ts`](../../../scripts/export-pages.ts).

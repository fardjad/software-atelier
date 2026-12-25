# CLI and installation reference

## Installation

Choose the distribution that fits how you run Atelier.

| Method             | Command                                                                                       | Requires Bun? | Supports workspace extensions?       |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------- | ------------------------------------ |
| mise (binary)      | `mise use -g github:fardjad/software-atelier`                                                 | No            | Yes (built-in runtime + Tailwind v4) |
| mise (npm)         | `mise use -g npm:software-atelier`                                                            | Yes           | Yes                                  |
| Standalone binary  | Download archive from [GitHub Releases](https://github.com/fardjad/software-atelier/releases) | No            | Yes (built-in runtime + Tailwind v4) |
| Bun global CLI     | `bun add -g software-atelier`                                                                 | Yes (>= 1.2)  | Yes                                  |
| Bun one-off        | `bunx software-atelier --help`                                                                | Yes (>= 1.2)  | Yes                                  |
| Library dependency | `bun add software-atelier`                                                                    | Yes (>= 1.2)  | Yes                                  |

### Standalone binary targets

Every GitHub Release publishes precompiled archives and `checksums.txt` for:

- `darwin-arm64` (Apple Silicon macOS) — `.tar.gz`
- `darwin-x64` (Intel macOS) — `.tar.gz`
- `linux-arm64` — `.tar.gz`
- `linux-x64` — `.tar.gz`
- `windows-arm64` — `.zip`
- `windows-x64` — `.zip`

## Environment variables

| Variable            | Default    | Description                                     |
| ------------------- | ---------- | ----------------------------------------------- |
| `ATELIER_WORKSPACE` | `.atelier` | Overrides the default workspace directory path. |

## Global options

| Flag            | Description                                        |
| --------------- | -------------------------------------------------- |
| `--skill`       | Print the embedded agent instructions (`SKILL.md`) |
| `--version, -V` | Print package name and version                     |
| `--help, -h`    | Print CLI usage                                    |

## Commands

| Command              | Purpose                                                                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serve`              | Start the local HTTP server (`--workspace`, `--port`, `--self-dev`)                                                                                                                                  |
| `listen`             | Wait for human signals and print JSON (`--workspace`, `--target`, `--once`)                                                                                                                          |
| `ack <id>`           | Acknowledge a signal (`--summary`, `--workspace`)                                                                                                                                                    |
| `init`               | Initialize a workspace (`--title`, `--goal`, `--playbook`, `--workspace`)                                                                                                                            |
| `snapshot`           | Print the full workspace snapshot as JSON                                                                                                                                                            |
| `search <query>`     | Full-text search across `docs/` and workspace artifacts (`--scope`, `--path`, `--doc`, `--tag`, `--initiative`, `--all-initiatives`, `--phase`, `--page`, `--tree`, `--kind`, `--limit`, `--format`) |
| `export-static`      | Build a read-only static site (`--workspace`, `--out`)                                                                                                                                               |
| `upsert-page`        | Create or update a Markdown page (`--slug`, `--phase`, `--title`, `--type`, `--status`, `--order`, `--parent`, `--depends-on`, `--body`)                                                             |
| `upsert-template`    | Create or update a document template (`--json`)                                                                                                                                                      |
| `upsert-decision`    | Record a decision (`--id`, `--title`, `--verdict`, `--rationale`, `--reversal-cost`, `--depends-on`)                                                                                                 |
| `upsert-glossary`    | Add or update a domain glossary term (`--area`, `--term`, `--definition`)                                                                                                                            |
| `upsert-diagram`     | Add or update an interactive SVG or Mermaid diagram (`--json`)                                                                                                                                       |
| `upsert-question`    | Add or update an interactive question (`--json`)                                                                                                                                                     |
| `save-plan`          | Save the executable plan (`--json`)                                                                                                                                                                  |
| `complete-step <id>` | Update a plan step status (`--status`, `--summary`)                                                                                                                                                  |
| `archive-done-steps` | Move completed steps out of the active plan                                                                                                                                                          |
| `submit-report`      | Submit a build report (`--json`, `--keep-done`)                                                                                                                                                      |
| `validate`           | Validate links, embeds, cycles, SVG geometry, and Mermaid syntax (`--strict`, `--format`)                                                                                                            |
| `migrate`            | Inspect or apply workspace migrations (`--apply`, `--emit-signal`, `--format`)                                                                                                                       |
| `check-layout`       | Verify repository files against `codebase-layout.yaml`                                                                                                                                               |
| `drift`              | Inspect cross-phase dependency staleness                                                                                                                                                             |
| `reconcile`          | Mark verified artifacts as reconciled (`--id` or positional IDs)                                                                                                                                     |
| `impact-report`      | Print the evaluated impact report                                                                                                                                                                    |
| `save-impact-report` | Save an impact report (`--json`)                                                                                                                                                                     |

Run `atelier --help` for the complete flag summary.

## Codebase Explorer (`codebase-layout.yaml`)

Configure `<workspace>/codebase-layout.yaml` (or an initiative-local `codebase-layout.yaml`) with:

- `root`: relative path from the workspace to the repository root
- `layers[]`: list of layer entries (`id`, `label`, `path`, `description`, optional `pageSlug`, `dirDescriptions`, and `target` spec tree)

Pages whose `slug` matches a layer's `pageSlug` automatically scope the explorer to that layer. Run `atelier check-layout` to verify layout alignment as a deterministic check.

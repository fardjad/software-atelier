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

- `darwin-arm64` (Apple Silicon macOS), `.tar.gz`
- `darwin-x64` (Intel macOS), `.tar.gz`
- `linux-arm64`, `.tar.gz`
- `linux-x64`, `.tar.gz`
- `windows-arm64`, `.zip`
- `windows-x64`, `.zip`

## Environment variables

| Variable            | Default    | Description                                     |
| ------------------- | ---------- | ----------------------------------------------- |
| `ATELIER_WORKSPACE` | `.atelier` | Overrides the default workspace directory path. |

## Global options

| Flag            | Description                                                 |
| --------------- | ----------------------------------------------------------- |
| `--skill`       | Print the embedded agent instructions (`SKILL.md`) and exit |
| `--version, -V` | Print package name and version                              |
| `--help, -h`    | Print CLI usage                                             |

## Core workspace commands

| Command               | Purpose                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serve`               | Start the local HTTP server (`--workspace`, `--port`, `--self-dev`)                                                                               |
| `listen`              | Wait for human signals and print JSON (`--workspace`, `--target workspace\|self-dev`, `--once`, `--lease <minutes>`)                              |
| `finish <task-id>...` | Save the result of one or more tasks (`--claim`, `--as done\|failed\|skipped` with `--summary`, or `--waits-for questions/<id>`, `--workspace`)   |
| `ack <signal-id>`     | Finish everything that is left in a signal as done. Rejected if `--claim` is no longer valid (`--summary`, `--claim`, `--verbose`, `--workspace`) |
| `renew <signal-id>`   | Extend a claim (`--claim`, `--lease <minutes>`, `--workspace`)                                                                                    |
| `release <signal-id>` | Return a claimed signal to the queue (`--claim`, `--workspace`)                                                                                   |
| `init`                | Initialize a workspace (`--title`, `--goal`, `--playbook`, `--workspace`)                                                                         |
| `update-config`       | Update initiative metadata or enabled phases (`--title`, `--goal`, `--phases p1,p2`, `--workspace`)                                               |
| `list-playbooks`      | List registered Playbooks (`--workspace`)                                                                                                         |
| `list-templates`      | List templates for the active Playbook (`--workspace`)                                                                                            |
| `list-initiatives`    | List all initiatives in the workspace (`--workspace`)                                                                                             |
| `new-initiative`      | Create an initiative (`--title`, `--goal`, `--playbook`, `--workspace`)                                                                           |
| `use-initiative`      | Switch the active initiative (`--id`, `--workspace`)                                                                                              |
| `scaffold-docs`       | Create seed pages from Playbook templates (`--phase`, `--workspace`)                                                                              |

## Page commands

All write commands return compact JSON acknowledgements by default. Pass `--verbose` when you need the full persisted object.

Pages and records have a `revision`, returned by reads and write acknowledgments. Pass it back with `--if-revision` to reject the write if the content changed since you read it.

A signal claim lasts 30 minutes unless `listen --lease` sets another duration. An expired claim is offered to the next listener.

| Command                       | Purpose                                                                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outline`                     | Print a compact (<3 KB) initiative map of phases, pages, and collection counts (`--workspace`)                                                                                              |
| `context --for <artifact-id>` | Print focused context for a page or record (`--workspace`)                                                                                                                                  |
| `list-pages`                  | List pages, optionally filtered by phase (`--phase`, `--workspace`)                                                                                                                         |
| `get-page <slug>`             | Read one page as JSON (`--no-guidance`, `--workspace`)                                                                                                                                      |
| `upsert-page`                 | Create or replace a Markdown page (`--slug`, `--phase`, `--title`, `--type`, `--order`, `--parent`, `--depends-on a,b`, `--summary`, `--body`, `--if-revision`, `--verbose`, `--workspace`) |
| `patch-page <slug>`           | Apply targeted Markdown updates (`--section <heading> --replace <text>`, `--find <old> --replace <new>`, or atomic `--json <hunks>`, `--if-revision`, `--verbose`, `--workspace`)           |
| `delete-page`                 | Delete a page by slug (`--slug`, `--workspace`)                                                                                                                                             |

`patch-page --section <heading> --replace <text>` replaces the text under a heading. Add `--append` to keep the existing text and add to it. With `--json`, pass an array of edits that are applied together: `{"find": "...", "replace": "..."}`, `{"section": "...", "body": "..."}`, or `{"section": "...", "append": "..."}`.

`serve` is for local use only. It has no login, listens on `127.0.0.1`, and rejects requests from other websites. See [Local use only](../../../SECURITY.md#local-use-only).

`serve --self-dev` is for working on Atelier itself. It builds the client from source, and saving a file under `src/` rebuilds it and reloads open browser tabs.

## Uniform record commands

Structured Playbook collections (`decisions`, `questions`, `glossary`, `diagrams`, `sources`, `plan`, `report`, or custom Extension collections) all go through the uniform Core `record` primitive.

| Command                                  | Purpose                                                                                                  |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `record list --collection <name>`        | List records in a collection (`--phase`, `--workspace`)                                                  |
| `record get <id> --collection <name>`    | Read one record by ID (`--workspace`)                                                                    |
| `record upsert --collection <name>`      | Create or update a record (`--id`, `--json <path-or-json>`, `--if-revision`, `--verbose`, `--workspace`) |
| `record delete <id> --collection <name>` | Delete a record by ID (`--workspace`)                                                                    |

## Archive, impact, alignment, and search commands

| Command              | Purpose                                                                                                                                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `archive close`      | Archive settled pages and Playbook collection snapshots into Iteration History (`--summary`, `--workspace`)                                                                                                     |
| `list-iterations`    | List archived iterations (`--workspace`)                                                                                                                                                                        |
| `impact-report`      | Print the evaluated impact report (`--workspace`)                                                                                                                                                               |
| `save-impact-report` | Save recorded impact measures (`--json <path-or-json>`, `--verbose`, `--workspace`)                                                                                                                             |
| `drift`              | Inspect cross-phase dependency staleness (`--all` for full graph, `--workspace`)                                                                                                                                |
| `reconcile`          | Mark verified artifacts as reconciled (`--id id1,id2`, `--verbose`, `--workspace`)                                                                                                                              |
| `validate`           | Validate links, embeds, cycles, Mermaid syntax, and Playbook validators (`--strict`, `--format json`, `--workspace`)                                                                                            |
| `migrate`            | Inspect or apply Playbook logical migrations (`--apply`, `--emit-signal`, `--format json`, `--workspace`)                                                                                                       |
| `search <query>`     | Search repo `docs/`, pages, archived iterations, and Playbook collections (`--scope all\|docs\|workspace`, `--path`, `--phase`, `--page`, `--tree`, `--collection`, `--kind`, `--limit`, `--format json\|text`) |
| `snapshot`           | Print the full workspace snapshot as JSON (`--workspace`)                                                                                                                                                       |
| `export-static`      | Build a read-only static HTML bundle (`--out <dir>`, `--workspace`)                                                                                                                                             |

Run `atelier --help` for the complete flag summary.

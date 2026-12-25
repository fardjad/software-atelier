---
name: software-atelier
description: Interactive HTML workspace (Atelier) and background signaling CLI for human-agent collaboration on discovery, domain modeling, architecture design, executable plans, and post-build reports. Use when planning non-trivial software work, running a grilling/domain-modeling session, or iterating on a build report.
---

# Software Atelier

Atelier is a self-contained Bun + TypeScript application that gives human and agent an interactive HTML workspace with a background signal loop.

## Core Rules

1. **Repo is the source of truth** for code and architecture; Atelier is the planning, review, and reporting surface.
2. **CLI-only workspace access**: Read and update workspace state strictly via `atelier` CLI subcommands (never hand-edit `.atelier/` files) so persistence remains adapter-portable.
3. **Progressive phases**: Start with **Discover** + **Plan**; enable **Discuss & Decide**, **Model & Design**, and **Report & Iterate** as scope grows.
4. **High-leverage review**: Focus human review on domain model & invariants → architecture & component boundaries → hard-to-reverse decisions.
5. **Visual-first authoring**: Proactively replace prose with visuals whenever explaining a flow, sequence, state machine, hierarchy, system boundary, or multi-option tradeoff, and never restate in paragraphs what the visual already shows:
   - **Markdown tables** for comparisons, metrics, and tradeoff matrices.
   - **Inline ```` ```mermaid ```` fences** inside any document for flows, sequences, lifecycles, and hierarchies.
   - **Interactive SVG diagrams (`atelier upsert-diagram`)** embedded inline via `[[diagram:<id>]]` when nodes, edges, or regions need zoom/pan and pin-level commenting.
6. **Clean human prose (`references/unslop.md`)**: Actively apply `references/unslop.md` to every document, decision, question, and plan you write. No em dashes, no `**Label:**` inline-header bullet slop, sentence-case headings, plain words, and concrete specifics.
7. **Proactive interactive formats**: Always choose the most ergonomic, interactive tool and format available instead of passive prose. For multi-item confirmations, scope picks, or tradeoffs, create an interactive `Question` via `atelier upsert-question --multi-select --options ...` (so the human gets checkboxes in the UI) instead of asking them to type numbers in chat.

## Running Atelier & Listening for Signals

Use the `atelier` CLI (run `atelier --skill` at any time to print these instructions):

```bash
# 1. Start the interactive web app for a target project workspace
atelier serve --workspace /path/to/repo/.atelier --port 4173

# 2. Listen for human signals in the background (blocks and prints JSON per signal)
atelier listen --workspace /path/to/repo/.atelier --once
```

When a signal arrives:
1. Inspect the signal JSON (`mode`, `signalTarget`, `items[]`).
2. Perform the requested work (codebase inspection, MCP fetches, grilling, domain modeling, diagram/plan updates).
3. Write updates via CLI subcommands (`upsert-page`, `upsert-decision`, `upsert-glossary`, `upsert-diagram`, `upsert-question`, `save-plan`, `complete-step`, `archive-done-steps`, `submit-report`). When handling an `execute-plan` signal, implement ONLY actionable steps (never execute `on-hold` steps), run all plan verification checks, mark each completed step via `atelier complete-step <step-id> --status done`, and submit the build report via `submit-report` (a `passed` report automatically archives `done` steps out of the active plan; or run `archive-done-steps` explicitly).
4. Check cross-phase dependency drift via `atelier drift`. **NEVER** run a blanket `atelier reconcile` to hide real downstream drift: either actually update the affected downstream docs/plan in phase order, or leave them flagged `stale` so the UI surfaces the stale badge and the user can trigger **Sync with Agent**. Only pass `--id <artifact>` to `atelier reconcile` for specific artifacts you verified need no change.
5. Acknowledge completion so the UI inbox updates, then **immediately re-arm** the background listener (both `listen --once` and `ack` print the exact re-arm command as a reminder):
   ```bash
   atelier ack <signal-id> --summary "Concise summary of changes" --workspace /path/to/repo/.atelier
   atelier listen --workspace /path/to/repo/.atelier --once &
   ```

## Workspace Validation & Migration (`atelier validate` / `atelier migrate`)

Atelier validates page integrity, cross-document links, diagram embeds, hierarchy/dependency cycles, declarative SVG geometry (viewBox bounds, overlaps, dangling edges, text overflow), and Mermaid v11 syntax across both standalone diagrams and inline page ` ```mermaid ` blocks:
- Run `atelier validate --workspace /path/to/repo/.atelier` (pass `--strict` to also fail on warnings).
- When templates or phases evolve, run `atelier migrate --workspace /path/to/repo/.atelier` to inspect deterministic auto-fixes and semantic LLM-assisted upgrades; pass `--apply` to run deterministic migrations and `--emit-signal` to queue remaining LLM-assisted items for an agent.
- `upsert-page` and `upsert-diagram` reject malformed metadata, unclosed code fences, broken SVG specs, and invalid Mermaid syntax at write time.
- Live UI exposes full validation via `GET /api/validation` and a header **Health / Validation** inspector with one-click agent repair (`POST /api/validation/fix`).

## Codebase Explorer (`codebase-layout.yaml`)

Atelier includes a built-in, language-agnostic **`codebase-explorer`** block (enabled by default on `layer-responsibility` pages), backed by `GET /api/codebase-explorer` and `atelier check-layout`:
- Configure `<workspace>/codebase-layout.yaml` (or initiative-local `codebase-layout.yaml`) with `root` and `layers[]` (`id`, `label`, `path`, `description`, optional `pageSlug`, `dirDescriptions`, and `target` spec tree).
- Pages whose `slug` matches a layer's `pageSlug` auto-scope to that layer; other pages browse all layers with filter pills.
- Run `atelier check-layout --workspace /path/to/repo/.atelier` as a deterministic fitness check in your Executable Plan.

## Workspace Extensions (Project-Specific Blocks & API Routes)

Keep Atelier's core skill (`src/`) 100% project-agnostic. Put project-specific interactive blocks, target layouts, and HTTP endpoints in `<workspace>/extensions/<name>/`:
- `server.ts` exports `registerRoutes({ app, service, events, workspaceDir })` — dynamically mounted by `createAtelierAppWithExtensions` / `startAtelierServer`.
- `client.tsx` exports `blocks: Record<string, CustomBlockRenderer>` — dynamically bundled by `buildClient({ workspaceDir })` and registered via `block-registry.ts`.
- Custom templates in `<workspace>/templates/*.yaml` declare those block IDs in `blocks: [...]` (ordering relative to `markdown-sections` controls above/below placement) and may set `phaseFlow: explicit-only` to opt out of automatic cross-phase edges.

## Self-Dev Mode (Evolving Atelier's Own UI)

```bash
bun run dev:self
bun run src/cli.ts listen --target self-dev --once
```

Click **Inspect UI** in the header, select any UI component, describe the change, and signal. When the agent edits `src/infrastructure/web/client/`, the server automatically rebuilds the bundle via `scripts/build-client.ts` (`bun run build:client`) and live-reloads the browser.

## Bundled References

- `references/grilling.md` — Relentless design-tree interview protocol (adapted from Matt Pocock, MIT).
- `references/domain-modeling.md` — Ubiquitous language, per-area glossaries, and reversal-cost decision triage (adapted from Matt Pocock, MIT).
- `references/architecture-lens.md` — Optional architecture lenses (CUPID, Ports & Adapters, components/slices) and executable fitness functions.
- `references/plan-report-contract.md` — Executable plan schema and mandatory post-build report loop.
- `references/unslop.md` — Embedded prose rules to strip AI writing patterns from all Atelier documents.

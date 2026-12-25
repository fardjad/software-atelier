---
name: software-atelier
description: Interactive HTML workspace (Atelier) and background signaling CLI for human-agent collaboration on discovery, domain modeling, architecture design, executable plans, and post-build reports. Use when planning non-trivial software work, running a grilling/domain-modeling session, or iterating on a build report.
---

# Software Atelier

Atelier is a Bun + TypeScript application that gives human and agent an interactive HTML workspace with a background signal loop.

## Core rules

1. **Repo is the source of truth** for code and architecture; Atelier is the planning, review, and reporting surface.
2. **CLI-only workspace access**: Read and update workspace state strictly via `atelier` CLI subcommands (never hand-edit `.atelier/` files) so persistence remains adapter-portable.
3. **Progressive phases**: Start with **Discover** + **Plan**; enable **Discuss & Decide** and **Model & Design** as scope grows.
4. **High-leverage review**: Focus human review on domain model & invariants -> architecture & component boundaries -> hard-to-reverse decisions.
5. **Visual-first authoring**: Replace prose with Markdown tables, inline `` ```mermaid `` fences, or interactive SVG diagrams (`atelier upsert-diagram`, embedded via `[[diagram:<id>]]`) whenever explaining flows, lifecycles, hierarchies, or tradeoffs. Never restate in paragraphs what the visual already shows.
6. **Clean human prose (`references/unslop.md`)**: Apply `references/unslop.md` to every document, decision, question, and plan. No em dashes, no `**Label:**` inline-header bullet slop, sentence-case headings, plain words, and concrete specifics.
7. **Structured Open Questions only (never plain-text question lists)**: Never write `## Open Questions` sections or plain-text question bullets inside page Markdown. Every open question, confirmation, scope pick, or tradeoff MUST be created as a structured `Question` via `atelier upsert-question` so it renders in the built-in Open Questions UI (`phase-questions` block and Open Questions view).

## Running Atelier and listening for signals

Run `atelier --skill` at any time to print these instructions.

```bash
# 1. Start the interactive web app for a target project workspace
atelier serve --workspace /path/to/repo/.atelier --port 4173

# 2. Listen for human signals in the background (blocks and prints JSON per signal)
atelier listen --workspace /path/to/repo/.atelier --once
```

When a signal arrives:

1. Inspect the signal JSON (`mode`, `signalTarget`, `items[]`).
2. Perform the requested work (codebase inspection, grilling, domain modeling, diagram/plan updates).
3. Read context with token-efficient CLI commands — prefer `atelier outline` (<2 KB map), `atelier get-page <slug> --no-guidance`, `atelier list-pages` / `list-decisions` / `list-questions` / `list-iterations`, and `atelier context --for <artifact>` over monolithic `atelier snapshot`.
4. Write updates via CLI subcommands: prefer `atelier patch-page <slug>` (`--find`/`--replace`, `--section`, or atomic `--json` multi-hunk) for targeted edits, alongside `upsert-page`, `upsert-decision`, `upsert-glossary`, `upsert-diagram`, `upsert-question`, `save-plan`, `complete-step`, `archive-done-steps`, `submit-report`, and `save-impact-report` (all return compact JSON acks by default; pass `--verbose` for full objects). When handling an `execute-plan` signal, implement only actionable steps (never execute `on-hold` steps), run all plan verification checks, mark each completed step via `atelier complete-step <step-id> --status done`, submit the build report via `submit-report`, and record plan measurements via `save-impact-report`.
5. Check cross-phase dependency drift via `atelier drift` (compact drifted-only output by default; `--all` for full graph). Never run a blanket `atelier reconcile` to hide real downstream drift: either update affected downstream docs/plan in phase order, or leave them flagged `open`/unaligned so the UI surfaces them. Only pass `--id <artifact>` to `atelier reconcile` for specific artifacts you verified need no change.
5. Acknowledge completion so the UI inbox updates, then immediately re-arm the background listener:

```bash
atelier ack <signal-id> --summary "Concise summary of changes" --workspace /path/to/repo/.atelier
atelier listen --workspace /path/to/repo/.atelier --once &
```

## Validation, migration, and self-dev

- Search repo `docs/` and workspace artifacts with `atelier search <query>` (narrow with `--scope docs`, `--path <folder-prefix>`, `--phase`, `--page`, `--tree`, `--kind`).
- Validate links, diagram embeds, cycles, SVG geometry, and Mermaid syntax with `atelier validate --workspace <dir>` (`--strict` fails on warnings). `upsert-page` and `upsert-diagram` also validate at write time.
- Inspect or apply template/phase upgrades with `atelier migrate --workspace <dir>` (`--apply` for deterministic fixes, `--emit-signal` for LLM-assisted items).
- For evolving Atelier's own UI, run `bun run dev:self` and `bun run src/cli.ts listen --target self-dev --once`.

## Canonical documentation and references

Avoid duplicating CLI flags, extension contracts, or methodology guides here; read the source-of-truth files directly:

- `docs/user/reference/cli.md` — CLI commands, flags, install methods, and `codebase-layout.yaml` schema.
- `docs/user/how-to/extend-atelier.md` — Workspace extensions (`.atelier/extensions/<name>/`) and npm library exports.
- `docs/user/how-to/export-static-site.md` — Read-only static HTML export (`atelier export-static`).
- `references/grilling.md` — Design-tree interview protocol (adapted from Matt Pocock, MIT).
- `references/domain-modeling.md` — Ubiquitous language, glossaries, and reversal-cost decision triage (adapted from Matt Pocock, MIT).
- `references/architecture-lens.md` — Optional architecture lenses (CUPID, Ports & Adapters) and fitness functions.
- `references/plan-report-contract.md` — Executable plan schema and post-build report loop.
- `references/unslop.md` — Prose rules to strip AI writing patterns.

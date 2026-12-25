# Workspace and signal architecture

Software Atelier separates the source of truth (your repository) from the collaborative planning surface (a local HTML app backed by `.atelier/`).

## Why a repo-local workspace

Storing initiatives, pages (`pages/<slug>.md` with sparse midpoint ordering), and shared collections as one file per record (`decisions/<id>.json`, `comments/<id>.json`, `glossary/<id>.json`, `diagrams/<id>.json`, `questions/<id>.json`, `sources/<id>.json`, split `plan/` and `impact/`) inside `.atelier/initiatives/<id>/` eliminates Git merge conflicts across parallel branches. Developer-local working state (`.atelier/.local/state.json` for `activeInitiativeId`, `.atelier/.local/initiatives/<id>/dependencies.json` for drift baselines, `signals.json`, and `inbox.json`) stays gitignored. Legacy monolithic `.atelier/` files are dual-read and automatically migrated on write.

All workspace mutations go through the `atelier` CLI so persistence stays behind the `WorkspaceRepository` port and can be replaced or embedded in custom packages.

## Progressive phases and drift

Initiatives start lightweight and expand only when scope warrants it:

1. **Discover** — problem brief, sources, constraints, and hypotheses.
2. **Discuss & Decide** — design-tree grilling and reversal-cost decision triage.
3. **Model & Design** — ubiquitous language glossaries, domain invariants, interactive diagrams, and architecture boundaries.
4. **Plan** — executable steps, deterministic verification checks, and post-build reports.

Artifacts declare upstream dependencies. When an upstream decision or document changes, Atelier flags downstream artifacts as `stale` so reviewers can update them in phase order instead of silently building from outdated assumptions.

## Human-agent signal loop

The browser UI never talks to an LLM directly. Instead, it writes structured signals to `.atelier/.local/signals.json`, and any coding agent can consume them through `atelier listen`:

```mermaid
sequenceDiagram
  participant Human as Human (Browser)
  participant Server as Atelier Server
  participant Store as .atelier/
  participant Agent as Coding Agent (CLI)

  Agent->>Store: atelier listen --once (blocks)
  Human->>Server: Comment, answer question, or trigger action
  Server->>Store: Write signal to .local/signals.json
  Store-->>Agent: Emit signal JSON & claim signal
  Agent->>Store: Update pages, diagrams, decisions, or plan via CLI
  Store-->>Server: File watch triggers SSE workspace-updated
  Server-->>Human: Live UI refresh
  Agent->>Store: atelier ack <id> --summary "..."
  Agent->>Store: Re-arm atelier listen --once
```

Because the protocol is plain JSON over stdout and CLI subcommands, Atelier works with any agent harness or terminal workflow.

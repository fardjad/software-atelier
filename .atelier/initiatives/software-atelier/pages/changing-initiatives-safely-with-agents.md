---
slug: changing-initiatives-safely-with-agents
type: problem-brief
phase: discover
order: 10
title: Changing Initiatives Safely With Agents
summary: "Changing initiatives with agents can feel unsafe: wrong or unfinished
  changes cannot be undone inside Atelier, and built-in agents lose context or
  work across several instances, so past information and earlier states are not
  reliably available to reach a desired state."
updatedAt: 2026-12-29T18:44:59.468Z
---

## Problem Statement

Changing an initiative with agents can feel unsafe. Agents edit workspace pages, records, comments, and project files over many tasks and several instances, and Atelier saves only the current content. Inside Atelier there is no undo, rollback, or timeline of changes. When an agent changes the wrong page, applies a decision incompletely, leaves partial edits when it stops, or contradicts earlier work, reversing it means editing each affected page, record, or file by hand, or finding an earlier commit in Git outside Atelier. Git only helps for work that was committed, and agents commit only when the project or the user tells them to.

Built-in agents also do not keep one shared memory of the work. Each role can run several instances, each a separate process with its own context. An instance loses its context when it stops, restarts, or receives a different model or instructions, and when another task needs the instance. At the **Max context tokens** limit, Pi replaces older context with a summary. Tasks and plan steps may be handled by another instance, and a `reviewer` step always starts empty. Later work gets only selected pieces of the past: results of the steps it depends on, earlier comments and their results, the names of changed files or artifacts, or a short note about what others changed. It does not get the earlier agents' full context or the earlier content of what they changed.

Neither a person nor an agent can reliably return to an earlier state, or reuse the complete past to reach a new desired state. An undo timeline and an agent that uses past information to achieve a desired state are two ideas that came up; neither exists today.

```mermaid
flowchart LR
  A[Agents change pages, records, and project files] --> B[Saving replaces current files]
  A --> C[Tasks spread across instances or start with empty context]
  B --> D[No undo, rollback, or change timeline in Atelier]
  C --> E[Only summaries and change lists pass to the next task]
  D --> F[Wrong or incomplete changes are hard to reverse]
  E --> G[Work continues from partial context or reconstructs intent]
  F --> H[Changing an initiative feels unsafe]
  G --> H
```

## Who Is Affected & Current Failure Modes

- **People changing an initiative with built-in agents.** A wrong or partial change has to be repaired page by page, record by record, or file by file, or recovered from Git outside Atelier. A deleted page or record is gone unless it was captured in a closed iteration. A CLI save without `--if-revision` replaces what is there, and pages and records store no author or history to show who changed them and why.
- **People executing a chain or plan through several tasks and instances.** The agent that continues may not be the one that did the earlier work, may start with an empty context, or may see a compacted summary. It can repeat work, miss why a page says what it says, or change from a partial view. In a plan it gets the results of the steps it depends on, not the whole plan's work. A `reviewer` step always starts empty.
- **People running several agents or instances at once.** Different instances and roles work in parallel with separate contexts. Tasks on the same page or record wait for each other and then receive a brief note of what changed and why. Tasks on different pages can drift apart, and tasks that contradict each other stop to ask the user which one counts. Several external listeners with one name do not wait for each other and can change the same files.
- **People trying to understand or recover the current state.** Pages and records store only `updatedAt`, not who changed them or a previous version. What an agent did stays on that machine and is limited: run history keeps the last 200 tasks, and per-task change snapshots exist only for task results. An iteration keeps a snapshot only of work archived at close. A reviewer cannot reconstruct a full history of choices and edits from the workspace alone.

## Current Reality & Evidence

```mermaid
flowchart LR
  S[Page or record save] --> O[Replaces current file]
  O --> N[No previous version stored by Atelier]
  T[Task ends or runs on another instance] --> L[Context gone, compacted, or not shared]
  L --> P[Next task gets summaries, dependency results, and change names]
  N --> X[Cannot undo or restore an earlier state]
  P --> X
  G[Git outside Atelier] -->|only committed work| X
  I[Closed iteration snapshot] -->|only at close, no restore| X
```

### Saving replaces content; revisions are not history

- A page is one Markdown file and a record is one JSON file. `savePage` and `saveRecord` replace them (`src/infrastructure/persistence/filesystem-repository.ts:1129-1141,1194-1215`), and deleting removes the file.
- `revision` is a content hash computed when reading (`src/model/revisions.ts:1-18`; `src/model/initiative.ts:78-93`; `src/model/collections.ts:11-20`). It exists to reject a stale write, not to keep an old version. A command without `--if-revision` replaces what is there (`docs/user/explanation/architecture.md:115-120`).
- `apply-change-set` checks all edits before writing and saves either all of them or none, under the write lock (`src/application/atelier-service.ts:1291-1419`; `docs/user/reference/cli.md:162-170`). It does not provide a way to reverse a completed change set.
- Crash recovery prepares replacements in `.local/unfinished-change.json` so an interrupted multi-file save can finish or be set aside for repair (`docs/user/explanation/architecture.md:122-124`; `docs/user/reference/cli.md:219-221`). It is not history and does not undo a completed save.

### What past information exists, and its limits

| Mechanism | What it keeps | Limit for undo or past use |
| --- | --- | --- |
| Project Git repository | Committed versions of project and workspace files | Outside Atelier; not created or restored by Atelier; agents commit only when told; local data is ignored by Git |
| Closed iteration | Copies of settled pages and references to relevant records at close; the Playbook moves pages and deletes some records such as chains and grillings | Only exists at close, only for archived work; no operation restores it to the active workspace (`src/application/atelier-service.ts:2262-2387`; `src/playbooks/hyperagentic/close-iteration.ts:140-190`; `docs/user/explanation/architecture.md:136`) |
| Per-task change snapshots | Before and after trees for a task claim in `.local/agents/changes`, shown for a plan step with `atelier result get <step-id> --changes [--file ...]` | Local to the machine; tied to task ids; shows a diff only and cannot restore; not a timeline of all workspace changes (`src/infrastructure/changes/git-change-tracker.ts:47-126`; `src/application/atelier-service.ts:2150-2156`; `docs/user/reference/cli.md:86`) |
| Agent run history | Console and tool entries in `.local/agents/runs/`, shown for the last 200 tasks | Local, ignored by Git, capped at 200 tasks, often shortened; not workspace state or full reasoning (`src/infrastructure/agents/run-history.ts:20,94`; `docs/user/reference/built-in-agents.md:191`) |
| Comments, signals, and task results | Threads, summaries, `--next` notes, changed file and artifact names, and earlier work on the same artifact | Text written by people and agents; selected summaries only; does not preserve earlier content or complete context (`src/application/earlier-changes.ts:1-50`; `src/application/signal-tasks.ts:1280-1325`) |
| Live instance context | The conversation of one running built-in agent instance | One instance only; emptied on stop, restart, model or instruction change, or another task taking the instance; compacted into a summary at the token limit (`docs/user/reference/built-in-agents.md:9,17,95`; `docs/user/how-to/run-agents.md:36`) |

### Agents lose or split context

- Each role has minimum and maximum instances, and extra instances start when tasks arrive (`docs/user/reference/built-in-agents.md:11`). Each instance is a separate process with its own context (`docs/user/explanation/architecture.md:164`). An idle instance may stop, and another task may take its place; a reply gets its old context only if the same instance still has the thread (`docs/user/reference/built-in-agents.md:95,149`).
- Plan steps are tasks of their own and get the results of the steps they depend on. Warm instance reuse is conditional: same `contextGroup` or a directly following step, within the token and idle limits, with valid settings and Git baseline. Otherwise the step starts with an empty context, and `reviewer` always starts empty (`docs/user/reference/built-in-agents.md:165`; `docs/user/how-to/run-agents.md:110-112`).
- When a task ends early, nothing is reverted. The next agent that edits project files gets the list of changed files and is told to look at them (`docs/user/reference/built-in-agents.md:149`; `src/application/signal-tasks.ts:1315-1325`). The earlier version of those files is not kept by Atelier.
- Two tasks about the same page or record wait for each other and start with what the other one changed and why; the next task gets at most the last few relevant finished tasks as text, with summaries and changed artifact names (`src/application/earlier-changes.ts:1-50`). Work on different pages, records, and project files can proceed in parallel in different instances with no shared context.

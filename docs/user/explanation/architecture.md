# Workspace and signal architecture

Software Atelier separates the source of truth (your repository) from the collaborative planning surface (a local HTML workspace backed by `.atelier/`). The codebase is split into three layers with strict zero-privilege parity.

## Three-layer architecture

| Layer                              | Location                                                                               | Owns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Must not own                                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Core                               | `src/model/`, `src/application/`, `src/infrastructure/`, `src/cli.ts`, `src/client.ts` | Persistence ports and adapters, uniform CLI primitives (`pages`, `record`, `search`, `validate`, `drift`, `reconcile`, `archive`, `listen`, `finish`, `ack`, `operation`), tracked tasks, the `apply-change-set` operation, generic containers (`Playbook`, `Initiative`, open `PhaseId`, `PageDocument`, `CollectionRecord`), commenting (text selection, region capture, UI element, open target kinds), Inbox, Self-Dev inspector, resizable 3-pane shell, 2 document blocks (`guidance-banner`, `markdown-sections`), client registries, repo `docs/` browser, raw Impact telemetry, Iteration History container, and the upgrade gate | Imports from `src/playbooks/`, hardcoded phase unions, methodology-specific entity types, or custom per-playbook CLI subcommands |
| Embedded Playbook (`hyperagentic`) | `src/playbooks/hyperagentic/`                                                          | 4 phases (`discover`, `discuss`, `model`, `plan`), cover views, 16 templates, 8 typed collections (`decisions`, `questions`, `grillings`, `glossary`, `diagrams`, `sources`, `plan`, `report`), UI blocks and phase-nested sidebar views, placeholders such as `[[hyperagentic:diagram:login]]`, horizontal Grilling Tree canvas, right-click Grill actions, custom activity bar labels, Alignment and Archive policies, the instructions for upgrades, validators, approvals for decisions, the `incorporate-decision` operation, the grilling of pages in rounds, and scoped `/api/ext/hyperagentic/*` routes                            | Direct filesystem access or imports from internal `src/application/` or `src/infrastructure/` modules                            |
| Extensions                         | `.atelier/extensions/<id>/` or npm packages                                            | Project-local or packaged Playbooks, template overrides, UI blocks, placeholders, sidebar views, top-level views, operations, and a command and routes of their own                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Direct filesystem access to `.atelier/` internals or un-namespaced root Hono routes                                              |

Two automated fitness tests in `src/atelier.test.ts` enforce these boundaries on every run: `m-core-zero-hyperagentic-refs` scans all Core files for imports or literals from the Embedded Playbook, and `m-playbook-zero-privilege-parity` scans all Playbook files for internal Core imports or direct filesystem calls. The thin CLI executable composition root lives in `src/bin.ts` so `src/cli.ts` stays Core-only.

## Storage-agnostic Playbooks and default filesystem layout

Playbooks and Extensions never receive filesystem paths or database handles. They read and mutate workspace state strictly through Core's logical ports (`pages`, `records(collection)`, `iterations`, `initiative`, and `AtelierService`).

The default `FilesystemRepository` adapter stores shareable initiative data as one file per record under `.atelier/initiatives/<id>/` to avoid Git merge conflicts across branches:

```text
.atelier/
├── workspace.json         # version of the stored data
├── initiatives/<id>/
│   ├── initiative.json    # its title, goal, and Playbook
│   ├── pages/<slug>.md
│   ├── comments/<id>.json
│   ├── iterations/<id>.json
│   ├── impact/
│   └── records/<collection>/<id>.json
├── extensions/<id>/
└── .local/                # gitignored developer-local runtime state
    ├── state.json
    ├── versions.json
    ├── signals.json
    ├── inbox.json
    └── initiatives/<local name>/dependencies.json
```

`<id>` is a name that people can read, such as `payment-api`. It is made from the title when the initiative is created, and a new title does not change it.

Data in `.local/` is stored under a local name, which is the id and the time when the initiative was created, such as `payment-api-20261219T185606388Z`. The time comes from `createdAt` in `initiative.json`. The local name prevents that an initiative gets the data of another one:

- If you delete `payment-api` and create it again, the new one does not get the costs, signals, and keys of the old one.
- Two branches can each have their own `payment-api`. Each of them keeps its own local data.
- If somebody changes the id in Git by renaming the folder, the time stays the same, so Atelier finds the local data and renames it.
- If you copy the folder of an initiative, both have the same time. Atelier then only uses the one that it knows, and says what to do with the copy: delete it, or give it another `createdAt`.

The local data of an initiative that is only on another branch stays until you delete the initiative in Atelier.

## Alignment, archive, and upgrades

Core owns the mechanics for drift, archiving, and upgrades, while each Playbook supplies the methodology rules.

### Alignment policy

Core computes content-hash baselines, tracks explicit dependency edges, and runs `reconcile`. A Playbook supplies declarative `phaseFlow`, `templateDependencies`, and `settleRules` (plus optional TypeScript hooks) that govern how pages move through `open`, `aligned`, and `settled`.

### Archive policy

Core snapshots settled pages into generic `pagesByPhase` iteration records and clears archived pages from active phases. Templates declare `archivePolicy` (`archive-on-close` or `keep-living`). Playbooks supply stage connectors, collection snapshots, cleanup hooks, and `iterationPhaseExtras` renderers (for example, highlighting linked decisions if you point at a page under Iterations).

### Upgrades

Core and each Playbook have a version for the data that they store. It only changes when existing data has to change, so most releases need no upgrade. Atelier contains no code that converts old data. Instead, an agent does it with written instructions.

| What                                      | Where its version is                                      |
| ----------------------------------------- | --------------------------------------------------------- |
| Data of Core in Git                       | `coreDataVersion` in `.atelier/workspace.json`            |
| Data of a Playbook in an initiative       | `playbookDataVersion` in the `initiative.json` of it      |
| Data on this machine, which is not in Git | `.atelier/.local/versions.json`, also for each initiative |

Everything that opens a workspace compares these versions first: the web app, the listener, and all other commands. If the data is older, Atelier stops, changes nothing, and prints a prompt. It has the complete instructions of Core and of the Playbooks, for all versions in between. You give it to your coding agent. If the data is newer, Atelier asks you to update it.

The data in Git and on your machine are compared separately. If a colleague upgraded the workspace and you pull it, your prompt only covers your own data. The local data of an initiative that is only on another branch waits until you switch to that branch, and its open tasks stay as they are.

Programs that run already compare the versions again before each write, because you can switch to a branch that is not upgraded. The web app then shows the prompt, and the listener and the controller end with it.

## Human-agent signal loop

```mermaid
sequenceDiagram
  accTitle: Human-agent signal loop
  accDescr: The human submits feedback, the server writes a signal, and the agent claims it and updates the workspace. The server refreshes the browser, and the agent finishes the tasks before it listens again.
  participant Human as Human (Browser)
  participant Server as Core Server + Scoped Playbook Routes
  participant Store as Core WorkspaceRepository
  participant Agent as Coding Agent (CLI)

  Agent->>Store: atelier listen --agent <name> --initiative <id> --once (blocks)
  Human->>Server: Comment, answer question, or trigger action
  Server->>Store: Write signal to .local/signals.json
  Store-->>Agent: Emit warm signal JSON and claim signal
  Agent->>Store: atelier page patch / atelier hyperagentic record upsert <name>
  Store-->>Server: File watch triggers SSE workspace-updated
  Server-->>Human: Live UI refresh
  Agent->>Store: atelier finish <task-id> --claim <claim-id> --as done --summary "..."
  Agent->>Store: Re-arm atelier listen --agent <name> --initiative <id> --once
```

If the agent stops before it finishes the tasks, its claim expires after 30 minutes and the signal is offered again. You can also choose **Send again** in the browser. **Cancel** withdraws a signal that no agent has claimed yet. Its comments stay open, and you can send them again later.

## Tracked tasks

A signal contains one or more tasks, each with its own status and result. A task has what was asked for, the agent that you chose for it (`chosenAgent`), and the agent that has or had it (`agent`). The status of a signal is not saved, because it follows from its tasks: ready, claimed, waiting, or done. An agent can finish three of four comments and report that the last one failed, and only that comment stays open. A Playbook can connect its own records to tasks. In the Embedded Playbook, each step of a plan is one. A task can also list checks. Its agent reports the result of each, and a task with a failed one cannot be done. If tasks were sent as one execution and several agents shared them, the handler can add a last task, such as one for the build report.

A task can wait for a record, such as an open question. The claim is given back, and the task returns with the answer once the record is settled. Atelier then sends one signal for everything that waited for it.

## Operations

An operation is a complete piece of work that an agent runs with one command. Core provides `apply-change-set`. Playbooks and extensions add their own through the same contract.

An operation receives the current state and three abilities: read again, apply a change set, and align artifacts with chosen upstreams. It never receives file paths. The whole run holds the write lock, and a change set is checked completely before its first file is written. A crash in the middle of writing can still leave a part of it saved, because the files are replaced one by one.

A page or record drifts when the text of something that it directly depends on changes. Something further away does not mark it. If a change matters there too, the page or record in between changes as well, and that marks the next ones. Accepting or confirming a decision does not change its text, so nothing drifts.

Saving a page or record never clears its drifted mark. `incorporate-decision` clears it only for the decision it applied, so a page stays drifted if something else changed as well.

## Built-in agents

The controller is a process of its own that runs the agents of one initiative. It connects to the web app and asks it for tasks, so only the web app and the CLI open the workspace. Each instance of a role is one more process, which runs [Pi](https://github.com/earendil-works/pi). Only `src/infrastructure/agents/pi/` knows Pi. The rest of Core knows roles, tasks, and results, and the Playbook defines most of the roles and which tasks they get.

A claim protects against work that is done twice. The controller renews the claims of its instances. If it cannot reach the web app, it pauses them before a claim ends, so nobody else works on the same task at that moment.

Two things can only be used by one task at a time: the project files, and each page or record. A task that needs one of them waits until it is free, and starts with what changed in the meantime.

## External agents

An external agent is one that you run yourself, such as Claude Code. Its listener writes its name, its roles, and the time until which it counts as listening to `.local/agents/external.json`. The listener renews this about every 10 seconds, and the entry is valid for 30 seconds. While the agent works, its claim says that it is there, because `listen --once` ends with each signal.

A task that you gave to an agent waits for that agent. For all others, a role that runs comes first. If it does not run, an external agent gets the task if it has the role that the plan step names, or the one that would do this work with Auto. Several listeners with the same name are one agent, so Atelier does not keep them from changing the same files.

Two external agents follow the same rules about project files, pages, and records as built-in ones. An agent that listed only roles that do not edit project files does not have to wait for them.

## Approvals

Only the user accepts a decision. The Embedded Playbook checks this each time a decision is saved, whether through the CLI, a change set, or the web API. The approval links to a comment, an answered question, a message in the console of an agent, or a quote, and keeps a copy of the words.

A decision that no longer applies gets the status `replaced`. It names the decisions that apply instead, or says why it no longer applies, and this needs an approval as well. The browser hides replaced decisions until you select their filter, and links to them still open them. `atelier validate` warns about pages and accepted decisions that depend on one.

This prevents mistakes, not a hostile agent. An agent with shell access runs as the same user as you, so it could write files or call the web API directly.

## Concurrent writes

The server and each CLI command are separate processes that write to the same workspace. Every change takes a workspace write lock in `.local/write.lock`, so one change finishes before the next one reads. The operating system releases the lock if a process crashes. Files are replaced in one step, so readers never see a partial file.

The lock does not cover the time an agent or person spends editing. For that, pages and records have a revision derived from their content. A save that includes the revision it was based on is rejected if the stored content has changed. The browser editor always does this. For CLI callers it is optional (`--if-revision`), and a save without it still replaces the stored version.

Because the protocol uses JSON over stdout and Core CLI subcommands, Atelier works with any coding agent harness or terminal workflow.

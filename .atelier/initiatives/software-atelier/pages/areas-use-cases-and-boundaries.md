---
slug: areas-use-cases-and-boundaries
type: architecture-boundaries
phase: model
order: 100
dependsOn:
  - solution-code-layout
  - problem-code-and-domain
  - playbooks-get-a-narrow-atelier-interface
  - core-calls-an-execution-a-series
  - serve-takes-the-next-free-port
  - shared-code-goes-into-infrastructure-shared
title: Areas, use cases, and what runs between them
summary: The imports between areas, the use cases, what Playbooks get instead of
  AtelierService, the generic mechanisms, and how a command finds and checks the
  web app.
updatedAt: 2026-12-29T23:45:53.869Z
---

Follows [Layers first, then areas](page:solution-code-layout) and answers what it leaves for the model. The layout and the decisions there stay as they are.

## Terms

| Term | Meaning |
| --- | --- |
| Use case | One thing that somebody asks of Atelier, with its variants, such as saving a page. It has its own folder. |
| Port | What a use case needs from outside, declared in its `ports/`. |
| Area interface | `index.ts` of an area in `model/` or `application/`. Other areas import only this. |
| `Atelier` | The narrow interface that Playbooks and extensions get instead of `AtelierService`. |
| Task origin | What a task was made for, such as a plan step. |
| Series | Tasks that belong together: those sent together and their follow-ups. Its origin hears when all are finished. In Hyperagentic it stays an execution. [It is Core's word for an execution](/initiatives/software-atelier/views/decisions#record-core-calls-an-execution-a-series). |
| Awaited record | A record that a task can wait for, such as a question in Hyperagentic. |
| Result fields | What the result of a task has to say besides done, failed, or skipped, such as checks. |

## Which area imports which

An arrow means "may import". An area imports only the interface of another, and never one against the arrows.

```mermaid
flowchart LR
  subgraph Core
    E[extending] --> A[agents]
    A --> S[signals]
    S --> W[workspace]
  end
  subgraph Hyperagentic["Embedded Playbook"]
    PB[playbook] --> C[chains]
    C --> G[grilling]
    G --> PL[plans]
    PL --> D[decisions]
  end
```

The arrows also reach further along the line: `extending` may import `signals` and `workspace`, and `chains` may import `plans`. The Playbook imports only the public entry points of Core, never an area.

Where a lower area needs a higher one, it declares a port, and the higher one implements it:

| Declared by | It needs | Implemented by |
| --- | --- | --- |
| `signals/`, claiming | Which tasks this claimant may take | `agents/`, routing |
| `signals/`, finishing | Freeing instances and the project files | `agents/` |
| `signals/` | Task origins and awaited records of the Playbook | `extending/` |
| `workspace/` | Telling what was saved or aligned, and sending signals | `signals/` |
| `workspace/` | Collections, policies, and the checks before a record is saved or deleted, of the Playbook | `extending/` |
| `workspace/`, impact | When signals were sent and claimed | `signals/` |
| `agents/` | Roles of the Playbook | `extending/` |
| `plans/` | The discussion and model behind a step | `chains/` |
| `plans/`, executing a plan | Marking the grillings of the plan as executed | `grilling/` |
| `decisions/`, answering a question | Whether a running grilling waits for the answer, and going on with it | `grilling/` |

Each area declares its own part of the Playbook contract, and `extending/` puts them together into `PlaybookBundle`. A part that hands a Playbook something of a higher area is in `extending/` itself: an operation with its context, the check before a record is saved, and a validator with its input. `RecordRef` and `SignalAction` move to `model/workspace/`, which otherwise would import `signals/`.

## Use cases

`AtelierService` goes. Its methods, and those of `SignalTasks`, become these folders in `application/`. Routing, instances, and project files leave `signal-tasks.ts` for `agents/`.

| Area | Use cases |
| --- | --- |
| `workspace/` | `manage-initiatives`, `read-content`, `search`, `save-page`, `save-record`, `apply-change-set`, `reconcile`, `close-iteration`, `check-versions`, `read-impact` |
| `signals/` | `send-signal` (also again, and cancel), `comment`, `claim-tasks` (renew, release), `finish-tasks`, `ask-user`, `manage-inbox`, `read-signals` |
| `agents/` | `manage-roles`, `route-tasks`, `manage-instances`, `manage-external-agents`, `hold-project-files`, `manage-keys` |
| `extending/` | `load-playbooks`, `list-contributions`, `read-snapshot`, `run-operation`, `validate` |

`read-snapshot`, `run-operation`, and `validate` are in `extending/`, the only area that may import all others: a snapshot and the context of an operation span the areas, and validators see comments, roles, and the Playbook.

In the Playbook:

| Area | Use cases |
| --- | --- |
| `decisions/` | `incorporate-decision`, `request-decision-task`, `decide` (accept, correct, confirm), `answer-question` |
| `plans/` | `execute-plan`, `finish-step` (also retry and review), `edit-plan` (change, archive), `record-measures` |
| `grilling/` | `start-grilling`, `save-round`, `continue-grilling`, `stop-grilling` |
| `chains/` | `list-chains`, `close-gap`, `close-iteration`, `read-start-page` |
| `playbook/` | None. It puts the areas together. |

## What Playbooks and extensions get

Playbooks, extensions, and library callers [get a narrow interface](/initiatives/software-atelier/views/decisions#record-playbooks-get-a-narrow-atelier-interface), and `AtelierService` is removed. A new public entry point, `software-atelier/application` (`src/application/index.ts`), has only types. It imports no `infrastructure/`, so the `application/` of a Playbook can use it.

`Atelier` has what the embedded Playbook calls today:

- **Read:** `getSnapshot`, `getRecord`
- **Change:** `upsertRecord`, `deleteRecord`, `updateInitiative`, `runOperation`, `runExclusive`. The editor of measures needs `deleteRecord`, which was added while the plan was carried out.
- **Signals:** `emitSignal`, `isAwaited`, `listUnfinishedOrigins`, `findOpenSeries`

`PlaybookServerContext` hands it to `registerRoutes` instead of `service`. A use case of a Playbook declares a port with the few of these that it needs, and `Atelier` fits it. Library callers make one with their adapters.

`start-page.ts` can then move inward: `recordAnchor` moves to `model/workspace/`, and it takes the snapshot type from this entry point.

## Generic mechanisms

| Core has today | Core gets | Hyperagentic keeps |
| --- | --- | --- |
| `QuestionSupport`, `AskedQuestion`, `isRecordSettled` | `awaitedRecords`, for each collection: when a record is settled, what it asks, and how a reply is saved. What an agent asks is a `UserRequest`. | Questions |
| `RecordedMeasure`, `StoredImpact`, `saveImpact`, the rule `measures-recorded`, `recordedMeasureIds`, measure components | Nothing new: record collections and the existing settle rules | Measures and the assessment of a plan, as records, with their components |
| `checks` on tasks and results, `CheckResult` | `resultFields` of a task origin: a schema, what the agent is told, and a rule that may refuse a result | Checks, and "a failed check is not done" |
| `execution`, `afterExecution` | `series`, `afterSeries` | Execution |
| `taskSources`, `source`, `sourceId` | `taskOrigins`, `origin`, `originId` | Its origins |

Where Core says step today, it says origin: `result get <origin-id>`, `finish --about <origin-id>`, and the same in the agent tools.

## Commands and the web app

```mermaid
sequenceDiagram
  participant C as Command or listener
  participant F as .atelier/.local/web-app.json
  participant W as Web app
  W->>F: Writes its address when it starts
  C->>F: Reads the address
  C->>W: Which workspace and code are yours?
  alt No file, no answer, or another workspace
    C-->>C: Say how to start it (the listener waits)
  else Loaded files changed, or other code
    W-->>C: Versions and hashes of the loaded files
    C-->>C: Say what to restart
  else Same code
    C->>W: The request
    W-->>C: The result
  end
```

**Finding it.** The web app writes its address to `.local/` and removes it when it ends. The command also asks for the workspace folder, so a stale or copied file does no harm. The agent controller finds it the same way, unless it gets `--port`. A second web app for a workspace does not start. If port 4173 is taken, [`serve` takes the next free port](/initiatives/software-atelier/views/decisions#record-serve-takes-the-next-free-port).

**Changed files.** The web app keeps a content hash of each file that it loaded: Atelier, Playbooks, extensions, and the packages that they import, also those passed to `runCli`. For each request of a command it compares them with the disk, and the list of `extensions/` too. A command therefore needs none of this code itself. Bun's `require.cache` lists the imported files (checked on Bun 1.5.0, without the entry file). The standalone program still has to be checked.

**Other code.** A command hashes the same Atelier files as the web app loaded, in its own installation. A standalone program has these hashes from its build. So the same release counts as the same code wherever it is installed. If they differ:

| Case | Who is older | The listener |
| --- | --- | --- |
| Versions differ | The lower version | Waits if the web app is older, and ends if it is older itself |
| Same version, the web app's files changed on disk | The web app | Waits |
| Same version, the listener's files changed on disk | The listener | Ends |
| Same version, two different copies | Unknown: name both folders | Waits |

**Broken connection.** If it breaks before a request is sent, nothing changed. If it breaks after, the command says that it does not know whether the change was saved, and what to read before trying again. It does not repeat it. The listener sends each claim request with an id of its own, and gets the same claim if it asks again with that id.

## Files outside the layout

| Files | Where |
| --- | --- |
| `src/index.ts`, `client.ts`, `bin.ts`, and `cli.ts` | Stay at the top of `src/` as entry files that only export and start. `software-atelier/cli` still exports `startCli`, `runCli`, and `RunCliOptions`, from `composition/`. |
| `embedded-assets.ts` | `infrastructure/adapters/` |
| `scripts/build-client.ts` | The build moves to `infrastructure/adapters/`, and the script calls it. |
| Code that several programs use and that is no port and no protocol, such as ending processes | [`infrastructure/shared/`](/initiatives/software-atelier/views/decisions#record-shared-code-goes-into-infrastructure-shared). Any program may import it, and it imports no program. |
| Shared test helpers and fixtures of `src/testing/` | `test/support/` at the root of the repository |
| Tests that span areas, such as `atelier.test.ts` and `docs.test.ts` | `test/` |

## Checks

A test reads the imports of every file, as `atelier.test.ts` does today, and checks:

- Layers only point inward, and `model/` does no I/O.
- Areas follow the arrows above, and go through `index.ts`.
- No program imports another. Only `composition/` does. `shared/` imports no program.
- The Playbook imports only public entry points.
- A use case imports no port of another use case.

Core is also checked for Hyperagentic terms in all its folders, not only in some. Whether a module is deep stays a matter of review.

[Code organization](docs/maintainers/reference/code-organization.md) gets the rules of [the solution](page:solution-code-layout) and of this page: the layers, the areas and their arrows, the folder of a use case, the boundary between Core and the Playbook, the programs of `infrastructure/`, where tests go, and the new entry point. Each rule is written once, and `AGENTS.md` links to it without repeating it.

## Your choices

[[hyperagentic:question:q-64c1b519]]

[[hyperagentic:question:q-7eabef00]]

[[hyperagentic:question:q-44eaa222]]

[[hyperagentic:question:q-711e63c6]]

[[hyperagentic:question:q-0bf3dc5c]]

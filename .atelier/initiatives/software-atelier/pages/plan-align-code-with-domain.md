---
slug: plan-align-code-with-domain
type: executable-plan
phase: plan
order: 100
dependsOn:
  - areas-use-cases-and-boundaries
  - solution-code-layout
  - problem-code-and-domain
title: "Plan: align the code with the domain"
summary: The steps that split src/ by layer and area, take the Playbook's
  concepts out of Core, and send commands through the web app.
updatedAt: 2026-12-29T18:50:31.038Z
---

Carries out [Layers first, then areas](page:solution-code-layout) and [the model](page:areas-use-cases-and-boundaries) for [Code and domain should align](page:problem-code-and-domain).

## Intent & Scope

`src/` is split by layer and then by glossary area, in Core and in the embedded Playbook. Core names nothing of the Playbook, each program of `infrastructure/` has its folder, and commands and the listener go through the web app. A test checks the rules, and they are written once, in the documentation.

## Before you execute it

The plan changes the program that runs it, and also how its data is saved. So do not run Atelier from the files that the steps change:

1. Commit the current changes, which include the work of the last plan. Make a Git worktree of that commit outside the project folder, so that the tests of the project do not read it, and run `bun install` there.
2. Start the web app, the controller, and your listener from that worktree, with `--workspace <this project>/.atelier`. Start the web app without `--self-dev`, because a Self-Dev change would go into the worktree. Your own agent runs its `atelier` commands from the worktree too.
3. Keep them until the build report is saved, and do not restart them from the project after a change, as `AGENTS.md` otherwise says. Then upgrade the workspace with the prompt that the new version prints, and start them from the project again. Commit the upgraded `.atelier/` before you push, because CI exports it.

## Order

```mermaid
flowchart TD
  G[Glossary areas] --> T[test/] --> I[Folders by program<br/>3 steps] --> M[Generic mechanisms<br/>3 steps] --> R1{Review}
  R1 --> A[Areas and use cases<br/>4 steps] --> P[Playbook layers<br/>2 steps] --> R2{Review}
  R2 --> W[Commands through the web app<br/>3 steps] --> R3{Review} --> D[Rules and AGENTS.md]
```

The steps run one after another, because almost all of them change the same files. Files move first without changing behavior, then Core loses the Playbook's concepts, so that less is divided afterwards. The commands come last, on top of the use cases.

## Explicit Constraints & Non-Goals

- Behavior stays, apart from what the decisions and the model change.
- A step runs the changed program only on a temporary workspace or a copy of this one, and never edits the files of this `.atelier/`.
- Other large files, such as `controller.ts` and `App.tsx`, are only moved. Dividing them is not part of this plan.
- [Each finished step is committed](/initiatives/software-atelier/views/questions#record-q-cd1ff453) with only its own files, after its checks pass. Nothing is pushed.

## Saved data and upgrades

| Change | Step | Version |
| --- | --- | --- |
| `source` and `sourceId` of tasks become `origin` and `originId`, `execution` becomes `series`, `checks` become result fields | `align-gen-tasks` | Core 8, and Hyperagentic 6 if its records change |
| Recorded measures and the assessment in `impact/` become records of the Playbook | `align-gen-measures` | Hyperagentic 6 |

Each version has one upgrade entry, which later steps extend.

## What other Playbooks and extensions change

- `AtelierService` goes. Routes get `atelier`, and library callers make an `Atelier` from their adapters.
- `taskSources`, `checks`, `afterExecution`, `QuestionSupport`, `isRecordSettled`, and the measure rule and components of `software-atelier/client` are replaced or go.
- An operation that a command calls runs in the web app, with its folder, environment, and terminal.

- `WorkspaceRepository` gives way to the ports of the use cases.
- Core no longer reads `impact/`. For an initiative with another Playbook, its files stay, unless the extension moves them into records of its own.

The `extensions` instructions of the upgrade say all of this.

## What a command does in the cases the solution left open

| Case | Command, and a waiting listener |
| --- | --- |
| No web app, and the workspace needs an upgrade or its version files cannot be read | Checks the version files itself and prints what it prints today. The listener keeps waiting. |
| Only a web app from before this change, on port 4173, which cannot say whose it is | Says to restart it if it serves this workspace, and otherwise how to start one. |
| An export in CI | `export:pages` starts a web app, exports, and stops it. If one runs already, it uses that one. |

## Documentation Impact

Each step updates the guides for what it changes. The rules reach [Code organization](docs/maintainers/reference/code-organization.md) with the step that makes them true:

| Rule | Step |
| --- | --- |
| Where tests go | `align-test-layout` |
| Programs of `infrastructure/` | `align-infra-commands` |
| Boundary between Core and the Playbook | `align-gen-measures` |
| Areas and their arrows | `align-model-areas` |
| Folder of a use case | `align-app-workspace` |
| The entry point `software-atelier/application` | `align-atelier-interface` |
| Layout of the Playbook | `align-playbook-screens` |

`align-docs` checks them all, and shortens `AGENTS.md` to the dotenv rules, where answers go, and links that say when to read them.

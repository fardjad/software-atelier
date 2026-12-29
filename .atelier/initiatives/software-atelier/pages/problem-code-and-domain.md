---
slug: problem-code-and-domain
type: problem-brief
phase: discover
order: 0
dependsOn:
  - the-embedded-playbook-stays-in-src
  - the-glossary-is-aligned-before-the-playbook-gets-areas
  - tests-sit-next-to-the-code-they-test
  - the-work-goes-in-three-steps
  - check-and-execution-are-hyperagentic-terms
  - core-code-sits-with-its-subject
  - documentation-skill-mcp-server-and-export-are-core-terms
title: Code and domain should align
summary: The layers in src/ are not split into areas or use cases, the embedded
  Playbook has no layers of its own, and Core holds concepts of that Playbook.
updatedAt: 2026-12-29T18:50:31.038Z
---

## Problem Statement

`src/` should follow the layers of ports and adapters, `model`, `application`, and `infrastructure`, and the glossary's areas should show inside them. The three layers exist, but the code does not get further than that:

- `model` and `application` are not split into areas.
- `infrastructure` has no rule for what goes where. Its folders are named partly after a technology and partly after a feature.
- `application` has no directory for each use case with its ports. Most use cases are in two files of more than 2,000 lines each.
- Modules are not deep, interfaces are wide, and the layers are not clean.
- `testing/` sits beside the three layers at the top of `src/`, although it is not a layer. The embedded Playbook also sits there, and by decision it stays in `src/playbooks/hyperagentic/`, with its three layers inside.
- The embedded Playbook has no layers or areas of its own.

The code also does not keep the glossary's boundary between Core and a Playbook. Concepts of the embedded Playbook live in Core's public contract, agent protocol, and storage.

A maintainer cannot tell from the code where a term or rule belongs, and changing one area means tracing behavior through several large files and deciding which copy is authoritative. This gets harder to manage as Atelier and the embedded Playbook grow.

The minimal Core makes the embedded Playbook's own layout part of this problem. Because Core provides only generic mechanisms, most of the methodology lives in `src/playbooks/hyperagentic/`. A maintainer should be able to find a phase, template, rule, operation, route, or screen there and change it in one place. Today the folder is a flat list of 42 files, two files hold thousands of lines, and behavior is assembled through callbacks and scattered modules, so nothing in the layout says where a part belongs.

```mermaid
flowchart LR
  L[Layers: model / application / infrastructure] -->|no areas or use cases inside| X[Terms and rules have unclear ownership]
  P[Embedded Playbook: 42 files, no layers or areas] --> X
  P --> C[Core shared contracts, data, and agent protocol]
  C --> X
  X --> M[Maintainers trace changes across large files and copies]
```

## Who Is Affected & Current Failure Modes

- **Maintainers changing what Atelier does.** No folder names the use cases. They are methods of `AtelierService` (`src/application/atelier-service.ts`, 2,482 lines) and functions in `src/application/signal-tasks.ts` (2,270 lines), so it is hard to see what one use case needs, and what a change to it can break.
- **Maintainers changing a glossary term or domain rule.** One term is spread across many modules. For example, `Question` appears in `src/model/playbook.ts`, `src/application/atelier-service.ts`, `src/infrastructure/agents/protocol.ts`, `src/infrastructure/agents/pi/tools.ts`, and `src/playbooks/hyperagentic/questions.ts`, `server.ts`, and `templates.ts`. Changing how questions wait for answers means finding and synchronizing all of them, and a missed file leaves behavior inconsistent.
- **Authors of other Playbooks and extensions.** The glossary says a Playbook defines its own rules and that terms in the Embedded Playbook area belong to that Playbook (`docs/user/reference/glossary.md:282-294`). In practice Core's public contract and data model still include `QuestionSupport`/`AskedQuestion`, `RecordedMeasure`, and the `measures-recorded` settle rule, and the public client API exports Measure components. Even the small 2-phase example Playbook imports `MeasureList` from `software-atelier/client` for its impact screen (`src/testing/example-playbook/client.tsx:1-5,55-61`). A Playbook that has no questions or measures still encounters Core fields named after those concepts.
- **Maintainers changing the embedded Playbook.** With a minimal Core, the Playbook carries most of the methodology. Its screens, rules, tasks, templates, and routes are spread across one flat folder; for example, `client.tsx` is 4,094 lines and `server.ts` registers 12 routes. Finding the place for a change means searching several unrelated files and relying on unwritten conventions.
- **Reviewers and agents working on the codebase.** Documentation says Core contains nothing from one Playbook and that two tests enforce the boundary (`docs/user/explanation/architecture.md:11-15`). The test only scans `src/model`, `src/application`, `src/infrastructure/web`, `src/infrastructure/extensions`, `src/cli.ts`, and `src/client.ts` for 13 fixed names (`src/atelier.test.ts:50-99`). It does not scan `src/infrastructure/agents`, `persistence`, `validation`, `changes`, `docs`, `events`, or `handoff`, and has no rule for measures, questions, decisions, areas, or use cases. Changes that cross the boundary pass the check.
- **Users of Atelier, indirectly.** Agent instructions and public screens carry Hyperagentic vocabulary into every initiative; for example `src/infrastructure/agents/instructions.ts:4,8` tells every built-in agent about decisions and questions, `src/infrastructure/agents/atelier-tools.ts:177` uses decisions and questions as examples, and `src/infrastructure/web/static-export.ts:100` describes exports as plans, decisions, and progress. Behavior meant for one Playbook therefore affects all Playbooks.

## Current Reality & Evidence

### Layers and areas in the source layout

The top level of `src/` has `model`, `application`, `infrastructure`, `playbooks`, and `testing`. The first three are the layers that Atelier should have. Inside them, the areas do not show:

- `src/model/` is one flat folder.
- `src/application/` is flat too, apart from `ports/` and `operations/`. No use case has its own directory or its own ports. Storage is one port, `WorkspaceRepository`, with about 30 methods.
- `src/application/` also holds what adapters do, such as the text and commands of the CLI and of agents (`cli-text.ts`, `agent-text.ts`, `role-command.ts`, `contributor-command.ts`).
- Imports between the three layers do point inward. The problem is what each layer holds and how it is divided.

| Glossary area | Where its code lives today (examples) |
| --- | --- |
| Workspace | `src/model/initiative.ts`, `src/model/collections.ts`, `src/model/dependencies.ts`, `src/application/atelier-service.ts`, `src/infrastructure/persistence/` |
| Signals | `src/model/signals.ts`, `src/model/tasks.ts`, `src/model/threads.ts`, `src/application/signal-tasks.ts`, `src/application/threads.ts`, `src/infrastructure/web/` |
| Agents | `src/model/roles.ts`, `src/model/external-agents.ts`, `src/application/task-routing.ts`, `src/infrastructure/agents/` (44 TS/TSX files), `src/infrastructure/web/client/agents/` (21 files) |
| Extending Atelier | `src/model/playbook.ts`, `src/model/templates.ts`, `src/model/operations.ts`, `src/model/collections.ts`, `src/application/playbook-registry.ts`, `src/application/contributors.ts`, `src/infrastructure/extensions/`, `src/client.ts`, `src/index.ts` |
| Hyperagentic (Embedded Playbook) | `src/playbooks/hyperagentic/` (42 files), plus parts in Core such as `src/model/impact.ts` and `src/model/playbook.ts` |

### Infrastructure has no organizing rule

`src/infrastructure/` is about 35,000 lines.

- `web`, `persistence`, `events`, and `validation` are named after a technology. `agents`, `changes`, `docs`, `extensions`, and `handoff` are named after a feature.
- The browser app is more than half of it, in `web/client/`. It runs apart from the server, but it sits inside the server's folder and imports `agents/model.ts` from the folder of another adapter.
- `agents/` holds parts of three processes side by side: the hub in the web server, the controller, and the instance that runs Pi.
- `web` and `extensions` import each other.
- `src/cli.ts` (1,650 lines) is an adapter, but it is at the top of `src/`.
- Which part runs where is said only in file comments, such as "This file must not load the SDK that runs the agents" in `agents/hub.ts`. No folder shows it, so no import rule can check it.

### Core contains embedded-Playbook concepts

- **Measures** are defined in the glossary only under Embedded Playbook (`docs/user/reference/glossary.md:292-294,349-354`), but Core declares `MeasureStatus`, `RecordedMeasure`, `EvaluatedMeasure`, and `StoredImpact.recordedMeasures` in `src/model/impact.ts:9-38`. Core's alignment contract has the `measures-recorded` rule and `recordedMeasuresCount`/`recordedMeasureIds` in `src/model/playbook.ts:125,134-143`, evaluated in `src/model/dependencies.ts:782-783`. Core stores and reads measures in `src/infrastructure/persistence/filesystem-repository.ts:1465-1482,1576-1594`, serves them through `src/application/atelier-service.ts:2395-2405`, and exports `MeasureList`, `MeasureEditor`, `MeasureScore`, `ImpactTiles`, and `CheckMeasuresButton` from `src/client.ts:60-72`.
- **Questions** are defined in the glossary only under Embedded Playbook (`docs/user/reference/glossary.md:372-376`), but Core exports `AskedQuestion` and `QuestionSupport` in `src/model/playbook.ts:307-333`, includes `questions?: QuestionSupport` in every `PlaybookBundle` (`src/model/playbook.ts:359-360`), and implements `ask`, `answerQuestion`, and `#questions()` in `src/application/atelier-service.ts:2018-2090,2135-2140`. The agent protocol and Pi tools expose question waiting in `src/infrastructure/agents/protocol.ts:105-122` and `src/infrastructure/agents/pi/tools.ts:102-121`.
- **Checks and executions** are defined in the glossary only under Hyperagentic (`term-check`, `term-agents-execution`), but Core's task model declares `execution` and `checks` on tasks and their results (`src/model/tasks.ts:67-74,151,185,210,317`), and Core's task logic groups tasks into executions and records check results (`src/application/signal-tasks.ts:103,1157-1179,1570-1651`).
- **Hyperagentic vocabulary** appears in generic Core surfaces: `src/infrastructure/agents/instructions.ts:4,8`, `src/infrastructure/agents/atelier-tools.ts:177`, `src/infrastructure/web/static-export.ts:100`, and `src/application/task-routing.ts:127` (`decision:<id>`).

### Embedded Playbook shape and layout

- `src/playbooks/hyperagentic/` is one flat folder of 42 files. It has no `model`, `application`, and `infrastructure` layers, and no areas. No folder or naming scheme separates phases, templates, schemas, rules, task sources, operations, views, routes, or upgrades. Files that work together do not sit together: for example, a page's rules are in `page-states.ts`, `validators.ts`, `policies.ts`, and `templates.ts`, while its screen is in `client.tsx`.
- `src/playbooks/hyperagentic/playbook.ts` wires the Playbook through callbacks: alignment and archive policies, six task sources, three operations plus grilling operations, validators, `checkRecordSave`/`checkRecordDelete`, `questions`, `signalActions`, and `registerServerRoutes` (`src/playbooks/hyperagentic/playbook.ts:291,343-386`).
- `client.tsx` is 4,094 lines, `server.ts` is 572 lines and registers 12 routes (`src/playbooks/hyperagentic/server.ts:48-392`), and rules are spread across `chain-rules.ts`, `chain-tasks.ts`, `chains.ts`, `close-iteration.ts`, `decision-tasks.ts`, `decision-checks.ts`, `grilling*.ts`, `page-states.ts`, `plan-rules.ts`, `plan-review.ts`, `policies.ts`, `templates.ts` (782 lines), `schemas.ts` (729 lines), and `validators.ts` (574 lines).
- Extensions can declare a Playbook in `playbook.yaml` (`docs/user/how-to/extend-atelier.md:19-27`, example in `src/testing/example-playbook/playbook.yaml`); `src/playbooks/hyperagentic/` has no such manifest. Its behavior is code and callbacks rather than one model that can be read.

### Documentation and checks disagree with the code

- `docs/user/explanation/architecture.md:11-15` defines Core as everything except `src/playbooks/`, says Core contains nothing that belongs to one Playbook, and says only `src/bin.ts` puts Core and the embedded Playbook together. `src/index.ts:39` also re-exports `./playbooks/index.ts`.
- `src/atelier.test.ts:50-99` enforces a fixed list of 13 forbidden names over a subset of Core paths, so it cannot detect the measures, questions, decision vocabulary, or missing areas described above.
- `docs/maintainers/reference/code-organization.md` describes the layout as it is: one `application/` folder with `AtelierService`, `ports/`, and `operations/`, and one folder for each Playbook. It does not mention areas inside a layer, or one directory for each use case.

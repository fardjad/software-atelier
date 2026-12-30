# Code organization

This page says where code belongs and which boundaries to keep. The [glossary](../../user/reference/glossary.md) is the vocabulary and ownership map. [How Atelier works](../../user/explanation/architecture.md) describes the same boundaries from the product side.

## Ownership comes from the glossary

The glossary has nine areas. The area of a term says who owns it and where its code belongs.

| Area              | Owner                                            | What belongs there                                                                                                                     |
| ----------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace         | Core                                             | Initiatives, pages, records, iterations, drift, validation, upgrades, and operations                                                   |
| Signals           | Core                                             | Comments, signals, tasks, claims, threads, the queue, and the inbox                                                                    |
| Agents            | Core, with roles and task sources from Playbooks | The role contract, running agents, the controller, external agents, and the Pi adapter; Playbooks add their own roles and task sources |
| Extending Atelier | Core                                             | The Playbook and extension contracts, registry, operations, placeholders, routes, and public entry points                              |
| Playbook          | The embedded Playbook                            | Its phases, page templates, record collections, roles, upgrades, and what puts its areas together                                      |
| Chains            | The embedded Playbook                            | Problems, chains, and sources                                                                                                          |
| Decisions         | The embedded Playbook                            | Decisions, approvals, topics, one-way doors, and questions                                                                             |
| Plans             | The embedded Playbook                            | Plans, plan steps, checks, executions, reviews, measures, and build reports                                                            |
| Grilling          | The embedded Playbook                            | Grillings, grilling rounds, and fresh checks                                                                                           |

- Start with the glossary area. A term in Playbook or one of its four areas belongs to `src/playbooks/hyperagentic/`, including its types, rules, stored data, routes, and views. Core may provide a generic mechanism, but it does not name or special-case that concept.
- A term in a Core area belongs to Core and works with any Playbook. Core does not assume a phase, page type, record collection, rule, operation, or action name from a Playbook. The only role in Core is the general assistant.
- When a term changes owner, move its type, rule, storage handling, route, and view together, and update the glossary.
- The glossary areas decide ownership. Code still follows the layer split below.

## Between Core and the Playbook

- The embedded Playbook in `src/playbooks/hyperagentic/` has no privileges. It uses the same public contract as an extension in `.atelier/extensions/<id>/` or a package. Its types, routes, screens, and tests must not need a private Core hook.
- What a Playbook needs from Core is a generic mechanism, which each Playbook fills with its own terms:

| Core has                                                                                              | Hyperagentic uses it for                                   |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Record collections and rules that settle a phase                                                      | Its records, such as measures and the assessment of a plan |
| `awaitedRecords`: when a record is settled, what it asks, and how a reply is saved                    | Questions                                                  |
| `taskOrigins`, `origin`, `originId`: what a task was made for. Core says origin where one says step   | Plan steps                                                 |
| `resultFields` of a task origin: what else a result says, what the agent is told, and what is refused | Checks, and that a task with a failed check is not done    |
| `series` and `afterSeries`: tasks that belong together, and the call when all are finished            | Executions                                                 |

- Core counts the activity for Atelier Impact. Hyperagentic adds measures and one-way doors, with their records, rules, and components. Other Playbooks choose their own records and views.
- Playbooks, extensions, and library callers get the narrow `Atelier` interface, never the use cases or adapters. `PlaybookServerContext` hands it to `registerRoutes` as `atelier`. A use case of a Playbook declares a port with the few methods that it needs, and `Atelier` fits it.

## Layers and imports

| Layer          | Folder                | What belongs there                                                                                 | Import rules                                                                                                                            |
| -------------- | --------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Model          | `src/model/`          | Types, invariants, and pure rules, such as drift, revisions, validation, and the Playbook contract | Other model files and pure libraries; no `application/`, `infrastructure/`, or `playbooks/`; no filesystem, network, React, Hono, or Pi |
| Application    | `src/application/`    | Use cases with their ports and the public application types                                        | Model and the other files of the application; no concrete adapter from `infrastructure/`                                                |
| Infrastructure | `src/infrastructure/` | The programs, what they tell each other, what implements the ports, and what they share            | Application and model; it implements ports and calls use cases                                                                          |
| Playbooks      | `src/playbooks/<id>/` | One Playbook for each folder                                                                       | Public Core entry points only; no internal `application/` or `infrastructure/` imports, and no filesystem access                        |

`model/` and `application/` have the same areas, in Core and in the embedded Playbook. Make modules deep, with simple and narrow interfaces.

The folders in `src/infrastructure/` show which program loads what:

| Folder                 | What belongs there                                                                                                         | May import, besides `application/` and `model/`                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `composition/`         | Reads the command line, creates the adapters, and starts a program                                                         | `adapters/`, `shared/`, `protocol/`, and each program it starts |
| `commands/`            | What a command does in its own process: sending it to the web app, what works without one, and writing an export           | `adapters/`, `shared/`, `protocol/`                             |
| `listener/`            | `atelier listen`, which asks the web app for work                                                                          | `shared/`, `protocol/`                                          |
| `web-server/`          | The HTTP and WebSocket server, which also runs the commands and writes their output, and what only it uses                 | `adapters/`, `shared/`, `protocol/`                             |
| `web-ui/`              | The React app. Code for one area is in `workspace/`, `signals/`, `agents/`, or `extending/`                                | `shared/`, `protocol/`, and in `main.tsx` `src/client.ts`       |
| `controller/`          | `atelier controller`, which runs the agents                                                                                | `adapters/`, `shared/`, `protocol/`                             |
| `controller/instance/` | The process of one agent instance, which runs Pi. The controller starts it without importing its code                      | `adapters/`, `shared/`, `protocol/`                             |
| `protocol/`            | What the programs tell each other                                                                                          | nothing else                                                    |
| `adapters/`            | What implements the ports, such as persistence and extension loading, the build of the browser app, and the embedded files | `shared/`, `protocol/`                                          |
| `shared/`              | Code that several programs use, with no port and no protocol                                                               | `adapters/`, `protocol/`                                        |

A program imports no other program, and `controller/instance/` counts as one of its own. Only `composition/` imports a program, and only with `import()` when it starts it, so that each process loads only what it runs and the web app watches no other program. `composition/` imports neither `web-ui/` nor `controller/instance/`, so each of those puts its parts together in its own folder. `adapters/`, `protocol/`, and `shared/` import no program. Where a program covers several areas, they show inside it, such as `web-ui/signals/`. A new program gets a folder of its own, such as `mcp-server/` for an MCP server.

Code that runs in the browser reaches no module of Node. `scripts/build-client.ts` only calls `adapters/build-client.ts`. Only `controller/instance/` loads the agent SDK (`@earendil-works/pi-coding-agent` and `pi-tui`), and other code takes only types from it. The MCP connections that the controller holds, in `adapters/mcp/`, use `@earendil-works/pi-mcp`. The rest of Core knows roles, tasks, and results, not Pi.

Workspace storage is behind the `store` ports of the use cases, which `FilesystemRepository` in `adapters/persistence/` implements. Together they are the type `AtelierRepository`. Model and application code do not read or write workspace files.

## Commands and the web app

[Installation and commands](../../user/reference/cli.md#the-web-app-has-to-run) says how commands behave. These rules are about the code.

A command that does one thing and exits is run by the web app. `commands/remote.ts` sends its arguments to `POST /api/command` (`protocol/commands.ts`), with the content of a file that `--json` names, and prints what comes back. `web-server/command-route.ts` parses the arguments again with `shared/command-arguments.ts`, and runs the command in `ContentChanges.asCommand`, so that it counts as `cli` and not as `browser`. A new command goes into `web-server/run-command.ts`. It must not read a path that the arguments name, or read the environment or folder of its own process for the caller. Only `commands/without-web-app.ts` and what `composition/` lists as running on the files open the workspace in a command; `test/architecture.test.ts` checks this. A test that runs a command starts a web app with `test/support/web-app.ts`.

The listener and `export` are clients of the web app too, with their own messages in `protocol/`. `listener/` asks `POST /api/listen` again and again, and `web-server/listen-route.ts` does one round of it. It keeps the id of a claim until it has the answer, so that a lost answer gets the same claim. `commands/export.ts` asks `POST /api/export` for the files of the website and writes them. That call names no folder: the web app must write to none that a caller names. Neither program reads or writes workspace files, which `test/architecture.test.ts` checks.

The web app publishes a local address in `<workspace>/.local/web-app.json`, and removes it when it ends. Clients verify the workspace reported by `GET /api/web-app` before using it. The address can be left behind after an abrupt exit; the workspace lock, not the address file, prevents two web apps from serving the same workspace. `shared/web-app.ts` handles discovery, and `shared/code-version.ts` compares hashes and release versions without loading the web app's code. Paths of Atelier files in the response are relative to the installation so the same release can be compared across installations. The standalone build embeds those hashes. Browser assets have their own reload mechanism. The controller finds the web app in the same way, unless it gets `--port`.

`web-server/web-app-code.ts` keeps a hash of each file that the web app loaded when it started: Atelier, Playbooks, extensions, and what these import. A command then needs none of this code itself. Code that the web app reads again while it runs, such as `client.tsx`, `playbook.yaml`, and templates, stops no command.

## Areas of the model

`src/model/` has one folder for each area of Core, and the public `index.ts`. Code goes into the folder of the area that it is about, even if the glossary lists its term under another area.

| Folder       | What belongs there                                                                        |
| ------------ | ----------------------------------------------------------------------------------------- |
| `workspace/` | Initiatives, pages, records, iterations, drift, page states, and the policies about them  |
| `signals/`   | Signals, tasks and results, comments, threads, awaited records, and the inbox             |
| `agents/`    | Roles and external agents                                                                 |
| `extending/` | The Playbook and extension contract as a whole, and whatever needs several areas for that |

An area may import only the areas above it in this table: `extending/` may import all of them, and `workspace/` imports none. It imports another area through the `index.ts` of that area, and its own files directly. Each model and application area names its exports in `index.ts`; it does not use `export *` there.

- Each area declares its own part of the Playbook contract, and `extending/` puts the parts together into `Playbook` and `PlaybookBundle`.
- What hands a Playbook something of a higher area is in `extending/`, such as an operation with its context, the check before a record is saved, and a validator with its input.
- Where an area needs something of a higher one, it declares the part that it reads or takes it as input. Search and impact in `workspace/` do this for comments and signals.

## Areas of the application

`src/application/` has the same four areas. Each has one folder for each use case, named after what it does:

| Area         | Use cases                                                                                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace/` | `manage-initiatives`, `read-content`, `search`, `save-page`, `save-record`, `apply-change-set`, `reconcile`, `close-iteration`, `check-versions`, `read-impact` |
| `signals/`   | `send-signal`, `comment`, `claim-tasks`, `finish-tasks`, `ask-user`, `manage-inbox`, `read-signals`                                                             |
| `agents/`    | `manage-roles`, `route-tasks`, `manage-instances`, `manage-external-agents`, `hold-project-files`, `manage-keys`                                                |
| `extending/` | `load-playbooks`, `list-contributions`, `read-snapshot`, `run-operation`, `validate`                                                                            |

- The folder of a use case has its code, a `ports/` folder that declares what it needs, and its tests. A port has only the methods that its use case calls. One adapter implements many small ports, so a signature can appear in more than one. A use case imports no port of another use case.
- What spans all areas is in `extending/`, such as a snapshot, the context of an operation, and validation.
- What several use cases of an area share is next to their folders. Other areas import the area through its `index.ts`.
- The areas follow the order of the model. An area gets what it needs from a higher one through a port, which the higher area implements. For example, `save-record` and `apply-change-set` declare the check before a save, and `load-playbooks` implements it.
- `src/infrastructure/shared/atelier.ts` connects the use cases to their adapters. Core programs call the use cases directly.

## Areas of the embedded Playbook

`src/playbooks/hyperagentic/` has its own `model/`, `application/`, and `infrastructure/`, with the same rules between the layers as Core. In `model/` and `application/`, an area may import the areas above it through their `index.ts` files:

| Area         | Model                                   | Application                                                                  |
| ------------ | --------------------------------------- | ---------------------------------------------------------------------------- |
| `decisions/` | Decisions, approvals, topics, questions | `incorporate-decision`, `request-decision-task`, `decide`, `answer-question` |
| `plans/`     | Plans, steps, checks, reviews, measures | `execute-plan`, `finish-step`, `edit-plan`, `record-measures`                |
| `grilling/`  | Grillings, rounds, fresh checks         | `start-grilling`, `save-round`, `continue-grilling`, `stop-grilling`         |
| `chains/`    | Problems, chains, sources, page states  | `list-chains`, `close-gap`, `close-iteration`, `read-start-page`             |
| `playbook/`  | Puts the areas together                 | Assembles the Playbook; no use cases of its own                              |

- `playbook/` is for the Playbook what `extending/` is for Core: its templates, schemas, validators, policies, roles, collections, upgrades, and id. A large file of these is divided by area.
- Use cases declare their own ports, as in Core. A lower area that needs a higher one takes it through a port or as input. For example, answering a question lets grilling resume a round.
- `model/` and `application/` import Core only through `software-atelier/model` and `software-atelier/application`, and never one of its areas. They import no React or Hono. A file there has fewer than 800 lines.
- What needs React or Hono, or imports `infrastructure/`, is in `infrastructure/`, also if it puts things together.

The embedded Playbook has two infrastructure programs. Neither imports the other. The top of the Playbook holds only its layers and any entry files.

| Program                      | Entry and area code                                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infrastructure/web-ui/`     | The client build loads `client.tsx`, which registers blocks, placeholders, and views from their areas. For example, questions are in `decisions/`, and the executable plan and Atelier Impact are in `plans/`. |
| `infrastructure/web-server/` | `playbook.ts` attaches `server.ts` to the server bundle. Each area's Hono routes call the Playbook's use cases. `server.ts` wires the ports that connect those use cases across areas.                         |

A program has its entry file at its top, and everything else in a folder of an area, in `playbook/` for what composes areas, or in `shared/` for code of several areas that belongs to none of them.

## Public entry points

A Playbook or extension imports only the public entry points:

| Entry point                | Package export                 | Used for                                                   |
| -------------------------- | ------------------------------ | ---------------------------------------------------------- |
| `src/index.ts`             | `software-atelier`             | Server and library code, and server-side extensions        |
| `src/application/index.ts` | `software-atelier/application` | Application types only: `Atelier` and `InitiativeSnapshot` |
| `src/client.ts`            | `software-atelier/client`      | Browser screens, blocks, views, and placeholders           |
| `src/model/index.ts`       | `software-atelier/model`       | Model types, rules, and Playbook contracts                 |
| `src/cli.ts`               | `software-atelier/cli`         | The command line                                           |
| `src/playbooks/index.ts`   | `software-atelier/playbooks`   | The embedded Playbook bundle for library callers           |

Inside this repository a Playbook imports the same public files, such as `../../model/index.ts` and `../../client.ts`. No module in `src/model/`, `src/application/`, or `src/infrastructure/` imports a concrete Playbook. `src/bin.ts` passes the embedded bundle to the CLI, `adapters/build-client.ts` builds its screens, and callers of the library pass the bundles they want. `src/application/index.ts` has only types and imports no `infrastructure/`, so the `application/` of a Playbook can use it. The entry files at the top of `src/` only export and start. The files of an extension and its routes are described in [Extend Atelier](../../user/how-to/extend-atelier.md).

## Names, tests, and checks

- Use glossary terms in types, functions, filenames, commands, routes, and documentation. `test/names.test.ts` rejects old names, and its list of replacements is in `test/support/old-names.ts`.
- Keep tests of one file next to the file they test as `<name>.test.ts`. Tests that span several areas or programs live in `test/`, and shared helpers and fixtures live in `test/support/`. None of them are published.
- `test/architecture.test.ts` checks the layers and areas, the ports of use cases, what imports a program, what Playbooks import and do, Hyperagentic terms in all of Core, the agent SDK, what commands, the listener, and `export` load, and that another Playbook works. Whether a module is deep stays a matter of review. When you add a boundary, add a check there.
- `test/docs.test.ts` checks the glossary page, links between documentation pages, and the examples in the guides.

Run these checks before you finish a change:

```bash
bun run check
bun run typecheck
bun test
```

CI also runs `bun run check:binary` and `bun run export:pages`. The [release guide](../how-to/releasing.md) has the complete verification list.

---
slug: solution-code-layout
type: note
phase: discuss
order: 30
dependsOn:
  - problem-code-and-domain
  - code-is-split-by-layer-then-by-area
  - the-embedded-playbook-has-its-own-layers-and-areas
  - dependencies-point-inward
  - the-embedded-playbook-stays-in-src
  - each-use-case-declares-its-own-ports
  - the-glossary-is-aligned-before-the-playbook-gets-areas
  - tests-sit-next-to-the-code-they-test
  - the-work-goes-in-three-steps
  - the-cli-and-the-listener-are-clients-of-the-server
  - check-and-execution-are-hyperagentic-terms
  - task-and-result-are-signals-terms
  - atelier-impact-is-a-core-term-that-hyperagentic-adds-to
  - core-code-sits-with-its-subject
  - documentation-skill-mcp-server-and-export-are-core-terms
  - problem-review-grilling-round-and-fresh-check-are-hyperagentic-terms
  - a-command-without-the-web-app-stops-and-says-how-to-start-it
  - commands-and-composition-replace-cli
  - infrastructure-has-one-folder-for-each-program
  - core-calls-it-task-origin
  - core-and-playbook-are-in-workspace
  - the-embedded-playbook-has-no-privileges
  - the-playbook-has-four-areas
  - the-listener-waits-for-the-web-app
  - a-command-stops-if-an-extension-changed
  - a-command-stops-if-the-web-app-runs-other-code
  - no-command-is-exempt-from-stopping
  - agents-let-atelier-through-their-sandbox
  - page-type-and-placeholder-are-terms
  - shared-code-goes-into-infrastructure-shared
  - architecture-rules-are-documented-and-agents-md-links-to-them
title: Layers first, then areas
summary: "The decided layout of src/: the layers model, application, and
  infrastructure, with areas inside, in Core and in the embedded Playbook."
updatedAt: 2026-12-29T18:50:31.038Z
---

Solves [Code and domain should align](page:problem-code-and-domain).

`src/` is split by layer, then by glossary area, in Core and in the embedded Playbook. `infrastructure` is split by program.

## Where the work stands

The work goes in [three steps](/initiatives/software-atelier/views/decisions#record-the-work-goes-in-three-steps):

1. **Glossary.** The terms, the areas of Core, and the areas of the embedded Playbook are settled. The glossary's Embedded Playbook section still has to be divided into these areas.
2. **Layout.** Decided, as described below.
3. **Refactoring.** Not planned yet.

## Layout

The use case `apply-change-set` is an example.

```
src/
  model/
    workspace/  signals/  agents/  extending/
  application/
    workspace/
      apply-change-set/            one folder for each use case
        ports/
        apply-change-set.ts
        apply-change-set.test.ts
    signals/  agents/  extending/
  infrastructure/
    web-server/
    web-ui/                        React app
    listener/                      atelier listen
    controller/
      instance/                    agent instances
    commands/                      commands that do one thing and exit
    composition/                   puts the program together
    protocol/                      what the programs tell each other
    adapters/                      what implements the ports
    shared/                        code that several programs use, with no port and no protocol
  playbooks/
    hyperagentic/
      model/
        chains/  decisions/  plans/  grilling/  playbook/
      application/
        chains/  decisions/  plans/  grilling/  playbook/   one folder for each use case inside
      infrastructure/
```

## Rules

### Layers and areas

- [Imports only go inward](/initiatives/software-atelier/views/decisions#record-dependencies-point-inward), from `infrastructure` to `application` to `model`. `model` does no I/O.
- [`model` and `application` have the same areas](/initiatives/software-atelier/views/decisions#record-code-is-split-by-layer-then-by-area).
- Modules are deep, with simple and narrow interfaces.
- [Each use case declares its own ports](/initiatives/software-atelier/views/decisions#record-each-use-case-declares-its-own-ports), with only what it needs. One adapter implements many small ports, so some signatures appear more than once.
- [A test sits next to the file that it tests](/initiatives/software-atelier/views/decisions#record-tests-sit-next-to-the-code-they-test). The exception is a test that spans several areas, which should be rare.

### Areas of Core

| Folder | What it holds |
| --- | --- |
| `workspace/` | Pages, records, drift, page states, and the alignment and archive policies |
| `signals/` | Signals, [tasks and results](/initiatives/software-atelier/views/decisions#record-task-and-result-are-signals-terms), comments, threads, claims, the inbox, and the queue |
| `agents/` | Roles, instances, routing, and task groups |
| `extending/` | The Playbook, which puts the policies together, extensions, and loading |

[Code goes into the folder of the area that it is about](/initiatives/software-atelier/views/decisions#record-core-code-sits-with-its-subject), even if the glossary lists its term elsewhere. The policies are therefore in `workspace/`, and the Playbook is in `extending/`, although the glossary [lists Playbook under Workspace](/initiatives/software-atelier/views/decisions#record-core-and-playbook-are-in-workspace). `extending/` uses `workspace/`, never the other way round.

### The embedded Playbook

- [It stays in `src/playbooks/hyperagentic/`](/initiatives/software-atelier/views/decisions#record-the-embedded-playbook-stays-in-src), with [its own three layers and areas](/initiatives/software-atelier/views/decisions#record-the-embedded-playbook-has-its-own-layers-and-areas).
- [It has no privileges](/initiatives/software-atelier/views/decisions#record-the-embedded-playbook-has-no-privileges), so it uses only the public interface of Core.
- Its `infrastructure` is divided like the one of Core, but only into what it has code for.
- [It has four areas](/initiatives/software-atelier/views/decisions#record-the-playbook-has-four-areas), chosen [from the corrected glossary](/initiatives/software-atelier/views/decisions#record-the-glossary-is-aligned-before-the-playbook-gets-areas) and checked against its files.

| Folder | Terms | What else it holds |
| --- | --- | --- |
| `chains/` | Problem, Chain, Source | Chain files, page states, the start page, closing an iteration |
| `decisions/` | Decision, Approval, Topic, One-way door, Question | Applying a decision to pages |
| `plans/` | Plan, Plan step, Check, Execution, Review, Measure, Build report | The tasks of plan steps |
| `grilling/` | Grilling, Grilling round, Fresh check | |
| `playbook/` | | What puts the areas together, as `extending/` does in Core: the Playbook, its templates, schemas, validators, policies, roles, collections, upgrades, and id. The large files are divided by area. |

What needs React or Hono, or imports `infrastructure`, is in `infrastructure/`, also if it puts things together. That is `client.tsx` and the other `.tsx` files, `server.ts`, and the part of `playbook.ts` that adds the routes of `server.ts` to the Playbook. In `application/` that part would import outward.

`start-page.ts` imports `recordAnchor` and the type `ClientSnapshot` from `src/client.ts`, the public interface for the browser, which imports the React app. So it cannot stay in `model/` or `application/` as it is: either what it needs moves inward, or the file goes to `infrastructure/`.

### Between Core and the Playbook

Hyperagentic terms belong to the Playbook, so Core changes:

- Measures and questions leave Core's contract. So do [checks and executions](/initiatives/software-atelier/views/decisions#record-check-and-execution-are-hyperagentic-terms). Generic mechanisms take their place.
- [Atelier Impact stays in Core](/initiatives/software-atelier/views/decisions#record-atelier-impact-is-a-core-term-that-hyperagentic-adds-to) for what Core can count. The Playbook adds measures and one-way doors.
- [What a task was made for is called its task origin](/initiatives/software-atelier/views/decisions#record-core-calls-it-task-origin) instead of source, also in `taskSources`.

## Infrastructure

[Each program has one folder](/initiatives/software-atelier/views/decisions#record-infrastructure-has-one-folder-for-each-program), because what matters most in this layer is which program loads what.

- A program imports no other program. Only `composition/` does, to start it.
- The controller starts an instance without importing its code.
- [`commands/` and `composition/` replace `cli/`](/initiatives/software-atelier/views/decisions#record-commands-and-composition-replace-cli). `composition/` reads the command line, creates the adapters, and starts the program. It imports each program only when it starts it, as `src/cli.ts` does with the controller today, so that the web app loads and watches no other program. It imports neither the web app in the browser nor an agent instance, so each of those puts its parts together in its own folder.
- Where a program covers several areas, they show inside it, such as `web-ui/signals/`.
- Code that several programs use, that implements no port, and that is no protocol goes into [`shared/`](/initiatives/software-atelier/views/decisions#record-shared-code-goes-into-infrastructure-shared). Any program may import it, and it imports no program. Ending processes, which the controller and an instance both do, is an example.
- An MCP server would get `mcp-server/`.

```mermaid
flowchart TD
  CO[composition] -->|starts| S[web server]
  CO -->|starts| CMD[commands]
  CO -->|starts| C[agent controller]
  CO -->|starts| L[listener]
  C -->|starts and manages| I[agent instances]
  I <--> C
  UI[web app in the browser] --> S
  CMD --> S
  CMD -->|init, recovery activate| F
  L --> S
  C --> S
  S --> F[workspace files, git, docs]
  C --> P[project files and git]
  I --> P
```

### Commands and the listener use the web server

This changes behavior, so it is more than a move of files.

- [The CLI commands and `atelier listen` go through the server](/initiatives/software-atelier/views/decisions#record-the-cli-and-the-listener-are-clients-of-the-server) instead of reading and writing workspace files. The server needs an API for what each command does. For example, `atelier page patch` asks the server to save the change.
- What a command changes still counts as coming from a command. Today a command records its changes as `cli` and the web app as `browser` (`ChangeOrigin`), and only `browser` is the user's own confirmation of a decision (`approvals.ts`). The web app therefore has to tell the two apart. If everything that goes through it were `browser`, an agent could accept a decision or answer a question as the user. The check that a change without `--initiative` does not reach the wrong initiative applies only to `cli` too. The web app therefore also has to know whether the command named the initiative, because its routes for an initiative always name one.
- [Without the web app, a command stops and says how to start it](/initiatives/software-atelier/views/decisions#record-a-command-without-the-web-app-stops-and-says-how-to-start-it). It starts no server. `serve`, and `init` before there is a workspace, work without one.
- [This also holds for agents whose sandbox blocks the web app](/initiatives/software-atelier/views/decisions#record-agents-let-atelier-through-their-sandbox). Codex allows no connection in its default `workspace-write` sandbox, and Claude Code with sandboxing on gives a command on Linux its own `localhost`, and on macOS does not let it connect there. The guides say how to let `atelier` through: `prefix_rule(pattern = ["atelier"], decision = "allow")` in the Codex rules, or `atelier *` in `sandbox.excludedCommands` of Claude Code. Such a rule lets every `atelier` command run outside the sandbox.
- Such a rule does not match every call. Codex and Claude Code keep a call in the sandbox if it has a redirection, a heredoc, or a substitution, or if it also runs a command that no rule covers, such as `| tee`. A call as `bunx software-atelier` or `bun run atelier` needs a rule of its own. So the instructions for agents (`--skill`) say to run `atelier` on its own, and the guides say to write the rule for the way the agent calls it. Codex's `network_access = true` and, on macOS, Claude Code's `sandbox.network.allowLocalBinding` avoid this, because the call stays in the sandbox and can connect, but they open more than Atelier.
- A command that cannot connect, and a listener that waits, say how to start the web app and that a sandbox may block it, because a command cannot always tell the two apart. They also say to start no second web app for a workspace that has one. Claude Code on Linux would let an agent start one inside its sandbox, where the next call cannot reach it, although both write the same files.
- A rule does not help an agent in a container or a VM that has its own `localhost`. The web app listens only on `127.0.0.1` and accepts only requests addressed to `localhost` (`local-only.ts`). Such an agent has to share the `localhost` of the web app, for example by running where the web app runs, and the guides say so.
- A command connects to the web app itself, also if `HTTP_PROXY` is set, as it is in some companies and sandboxes. Bun's `fetch` sends a request to `localhost` through that proxy unless `NO_PROXY` names it.
- `--version`, `--skill` without `--workspace`, and the `--help` of Atelier's own commands read no workspace, so they need no web app. `--skill --workspace` prints what the extensions add, and `--help` for the command of a Playbook or an extension lists what that one has. Both ask the web app like any other command.
- [`atelier listen` waits instead](/initiatives/software-atelier/views/decisions#record-the-listener-waits-for-the-web-app), as the agent controller does, because both run for a long time. It says that it waits and how to start the web app, and connects again after a restart.
- `recovery activate` works without the web app too, and on the files. With `--stop` it stops the web app, and without it, it refuses while one runs. This has to work with a web app of an earlier version, which has no API for this, so the command cannot go through it.
- A command only talks to the web app of its own workspace. Today the agent controller connects to port 4173 of `localhost`, or to `--port`, and the server only checks the id of the initiative. If commands did the same, `atelier page patch` in one project could change the pages of another. A git worktree or a second clone has its own copy of `.atelier/`, with the same initiative ids, so it is another workspace. Today its commands work on that copy with nothing running. After the change it needs a web app of its own, on another port.
- [A command also stops if an extension changed](/initiatives/software-atelier/views/decisions#record-a-command-stops-if-an-extension-changed) since the web app loaded it, changes nothing, and says to restart the web app. This is about what the web app reads only when it starts: `server.ts` and what it imports. `client.tsx` is built again while the web app runs, and `playbook.yaml` and `templates/` are read again, so a change of those stops nothing. The routes of each Playbook and extension (`contributor-routes.ts`) are the exception today. They are set up once, with the templates and phases from the start, and an extension that is added later has none. They have to read these again too, so that no command gets old ones.
- The listener waits if an extension changed too, so that it takes no signal that its agent could not work on.
- `atelier export` gets the data and assets of the website from the web app and writes them to `--out` itself. The assets are built for production, as for an export today, and are not the ones that the web app serves, which can be a development build. The web app writes to no folder that a request names. It accepts any local request, so a sandboxed agent that can connect could otherwise write outside its sandbox, and a relative path would mean the folder of the web app.
- If the web app could not load an extension, a command says which one and why, as today. Today each command loads the extensions itself and prints this. After the change only the web app loads them, so it has to pass this on. Otherwise `atelier validate` would pass without the checks of a broken extension, and only the terminal of the web app would say so.
- A failed extension does not make the listener wait, so that an agent can still get the task to fix it. As today, only the work of an initiative whose Playbook is not loaded is held back. It continues after the web app restarts with the fix. The listener loads no extensions any more, so it no longer restarts itself to load a fixed one (`restart-on-fix.ts`).
- [A command also stops if the web app runs other code](/initiatives/software-atelier/views/decisions#record-a-command-stops-if-the-web-app-runs-other-code), for example after an update of Atelier. It changes nothing and says what to restart. If the command is the older one, for example from another installation, it says that instead, because a restart would not help.
- What the listener does then depends on which is older. If the web app is older, it waits. If the listener is older, it takes no more signals, says to start it again, and ends, so that whoever runs it notices.
- Only code that the web app read when it started counts. A change of the React app, the controller, a command, or the listener stops no command, unless the web app loads the same file. This matters under `bun run dev:self` too, which restarts the web app only for code that the web app loaded.
- [No command is exempt](/initiatives/software-atelier/views/decisions#record-no-command-is-exempt-from-stopping), also not `finish`, `signal finish`, `signal renew`, or `signal release`. So an agent that changed an extension restarts the web app before it can save its result. It can ask the user to do that, but only in its own chat, because `finish --waits-for` stops as well. Its claim can lapse meanwhile, after 30 minutes by default.
- Built-in agents save through their tools and not through commands, so none of this stops them. Like the browser, they work with what the web app loaded, as today.
- The agent controller also stays as today. One with other code is only shown as outdated, and the web app checks and saves what its agents do.

## Documentation for maintainers and agents

[The architecture rules are documented for maintainers, and `AGENTS.md` links to them](/initiatives/software-atelier/views/decisions#record-architecture-rules-are-documented-and-agents-md-links-to-them). This is part of the solution, not a task for afterwards.

- The rules for maintainers are in [Code organization](docs/maintainers/reference/code-organization.md). It gets the rules of this page and of [the model](page:areas-use-cases-and-boundaries): the layers, the areas and which may import which, the folder of a use case, the boundary between Core and the Playbook, the programs of `infrastructure/`, and where tests go. Today it knows the layers and the glossary areas, but no areas or use cases inside the layers.
- Each rule is written once, in the documentation. `AGENTS.md` references it and does not repeat it.
- `AGENTS.md` is written efficiently, because an agent gets it in every session. It holds what an agent needs each time, and for the rest a link that says when to read it. Today its list of pages partly repeats the [documentation index](docs/README.md).

## Left for the model and the plan

The model has to say:

- Which use cases each area has. `AtelierService` and `signal-tasks.ts`, each more than 2,000 lines, have to be divided, without going as far as one folder for each method.
- What Playbooks and extensions get instead of `AtelierService` once it is divided. `software-atelier` exports it, and `registerRoutes` hands it to them, also to the embedded Playbook. This includes which public file has what the `application/` of a Playbook needs, because `src/index.ts` imports `infrastructure`.
- Which area may import which, and what interface each offers. Claiming a task needs routing, without an import from `signals/` to `agents/`.
- Which generic mechanisms replace measures, questions, checks, and executions.
- What Core says instead of step, which is how it calls the origin of a task in places such as `result get <step-id>`, `finish --about <step-id>`, and the agent tools. Plan step is a Hyperagentic term.
- Where tests that span areas, shared helpers, and fixtures go, including `src/testing/`.
- Where the files go that the layout does not show: the entry files of the package (`src/bin.ts`, `index.ts`, `client.ts`, `embedded-assets.ts`), and `scripts/build-client.ts`, which `src/` imports. Also what `software-atelier/cli` exports once `src/cli.ts` is divided.
- Where code goes that several programs use, but that implements no port and is no protocol. For example, the controller and the instance both use `agents/commands.ts` to end processes.
- How a command finds the web app of its workspace, also if several web apps run at once. Today `atelier serve` fails if port 4173 is taken.
- What a command does if the connection breaks after it sent a change, for example because the web app restarts, as it does under `bun run dev:self`. It cannot know whether the change was saved, so it must not say that nothing changed. A claim that a listener never received would be held until it lapses.
- How a command tells that the web app loaded other code of an extension, also code that the extension imports from elsewhere. An [extension that several projects share](docs/user/how-to/extend-atelier.md) has its code in an npm package, so an update of the package changes no file in `extensions/`.
- How a command tells that the web app runs other code, and which of the two is older. Today `codeVersion` (`code-version.ts`) is a hash of the paths, sizes, and change times of files, which has no order. It covers every source file except tests and the folders `client/` and `testing/`, so also the controller and the Playbook's `client.tsx`, which the web app does not load, and after the move also `web-ui/`, `commands/`, and `listener/`. A command and the web app load different files, so it does not work if each hashes its own. Both have to compare the files that the web app loaded. The same release installed twice, or once as the standalone program, must not count as other code. A program can also [start Atelier with more Playbooks](docs/user/how-to/extend-atelier.md) through `runCli`. A plain `atelier` command does not have their code, and an update of them changes no file of Atelier and none in `extensions/`.
- Which checks keep layers and areas clean, and how [Code organization](docs/maintainers/reference/code-organization.md) changes.

The plan has to say:

- How files that mix areas are divided, such as `model/initiative.ts`.
- With which step each rule gets into [Code organization](docs/maintainers/reference/code-organization.md), so that it does not describe code that is not there yet, and what `AGENTS.md` keeps.
- Which saved data changes, and needs an upgrade of workspaces. This includes `checks` and `execution` on tasks, the recorded measures, and the `source` field of tasks, if it is renamed too.
- What other Playbooks and extensions have to change. For example, `software-atelier/client` exports the components for measures, which the example Playbook uses. Also, an operation that a command calls runs in the web app, so it sees the folder and environment variables of the web app and not those of the command, and what it prints goes to the terminal of the web app.
- How the instructions for upgrading a workspace change. Atelier prints them for the coding agent (`upgrade-gate.ts`), and the [upgrade guide](docs/user/how-to/upgrade-a-workspace.md) has the user's steps. They tell the agent to stop the web app, and later to run `atelier validate`, `drift`, and `reconcile`, so they have to start it again first. Before the upgrade, they also run `drift` of the last version on a copy of the workspace. If that version already goes through the web app, the copy needs a web app of its own, because a command only talks to the web app of its own workspace. The web app does not start on a workspace that needs an upgrade, or with version files that cannot be read, for example after a merge conflict. Every command prints why today, so the plan also has to say what a command and a waiting listener say then.
- What the instructions for agents (`SKILL.md`) and the guide to [your own agents](docs/user/how-to/run-agents.md#use-your-own-agents) say about sandboxes, containers, and VMs.
- What the [extension guide](docs/user/how-to/extend-atelier.md) says instead about a listener that starts again by itself after a fix.
- What a command says when the web app that runs is from before this change. That one has no API for commands and cannot tell which code it runs.
- How an export in CI gets a web app. The script `export:pages` in `package.json`, which `.github/workflows/ci.yml` and `.github/workflows/pages.yml` run, and the [export guide](docs/user/how-to/export-static-site.md) run `atelier export` without one. `scripts/measure-agent-workflow.ts` also runs commands without one.

## Alternatives considered

### Layout of infrastructure

| Alternative | Why not |
| --- | --- |
| `server/` and `clients/` groups | Shows who serves and who connects, but is deeper and costs about the same to move. |
| `inbound/` and `outbound/`, as in ports and adapters | The pattern describes one program. The other programs fit neither folder. |
| By area, like `model` and `application` | Each folder would mix code of several programs, and large files would have to be split. |
| Keep today's folders and fix the mixed ones | Moves the fewest files, but leaves no single rule. |

### Other choices

| Chosen | Instead of |
| --- | --- |
| Playbook stays in `src/playbooks/` | Moving it to the root of the repository |
| Ports for each use case | Ports shared within an area |
| Policies in `workspace/` | Policies in `extending/`, as the glossary lists them |
| `commands/` and `composition/` | Keeping `cli/`, or only renaming it to `commands/` |
| Commands and listener go through the server | Both keep using the files, or only the listener connects |
| A command without the web app stops | Starting a server in the background or inside the command |
| A command stops if an extension changed | The web app loading the code again, or commands using what is loaded |
| A command stops if the web app runs other code | Stopping only for another release, or going on with a warning |
| No command is exempt from stopping | Finishing and renewing still work |
| The listener waits for the web app | Stopping like other commands, always or only at its start |
| Sandboxed agents let `atelier` through | Using the files if the web app cannot be reached, or commands and listener keep using the files |
| Check and Execution are Hyperagentic terms | Making them Core terms that any Playbook can use |
| Playbook areas `chains`, `decisions`, `plans`, `grilling` | Grilling inside `decisions/`, or one area for each phase |

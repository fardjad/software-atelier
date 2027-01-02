# Code organization

This page says where code belongs and which boundaries to keep. The [glossary](../../user/reference/glossary.md) is the vocabulary and ownership map. [How Atelier works](../../user/explanation/architecture.md) describes the same boundaries from the product side.

## Ownership comes from the glossary

The glossary has these areas. The area of a term says who owns it and where its code belongs.

| Area              | Owner                                            | What belongs there                                                                                                                     |
| ----------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace         | Core                                             | Initiatives, pages, records, iterations, drift, validation, upgrades, and operations                                                   |
| Signals           | Core                                             | Comments, signals, tasks, claims, threads, the queue, and the inbox                                                                    |
| Agents            | Core, with roles and task sources from Playbooks | The role contract, running agents, the controller, external agents, and the Pi adapter; Playbooks add their own roles and task sources |
| Extending Atelier | Core                                             | The Playbook and extension contracts, registry, operations, placeholders, routes, and public entry points                              |
| Playbook          | The embedded Playbook                            | Its phases, page templates, record collections, roles, upgrades, and what puts its areas together                                      |
| Chains            | The embedded Playbook                            | Problems, chains, and sources                                                                                                          |
| Decisions         | The embedded Playbook                            | Decisions, approvals, topics, one-way doors, and questions                                                                             |
| Plans             | The embedded Playbook                            | Plans, plan steps, checks, executions, reviews, and build reports                                                                      |
| Impact            | The embedded Playbook                            | Impact pages, measures, goals, results, and updates                                                                                    |
| Grilling          | The embedded Playbook                            | Grillings, grilling rounds, and fresh checks                                                                                           |
| Tests             | The embedded Playbook                            | The test pyramid and its layers                                                                                                        |

- Start with the glossary area. A term in one of the areas of the embedded Playbook belongs to `src/playbooks/hyperagentic/`, including its types, rules, stored data, routes, and views. Core may provide a generic mechanism, but it does not name or special-case that concept.
- A term in a Core area belongs to Core and works with any Playbook. Core does not assume a phase, page type, record collection, rule, operation, or action name from a Playbook. The only role in Core is the general assistant.
- When a term changes owner, move its type, rule, storage handling, route, and view together, and update the glossary.
- The glossary areas decide ownership. Code still follows the layer split below.

## Between Core and the Playbook

- The embedded Playbook in `src/playbooks/hyperagentic/` has no privileges. It uses the same public contract as an extension in `.atelier/extensions/<id>/` or a package. Its types, routes, screens, and tests must not need a private Core hook.
- What a Playbook needs from Core is a generic mechanism, which each Playbook fills with its own terms:

| Core has                                                                                              | Hyperagentic uses it for                                |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Record collections and rules that settle a phase                                                      | Its records, such as plans and measures                 |
| `awaitedRecords`: when a record is settled, what it asks, and how a reply is saved                    | Questions                                               |
| `taskOrigins`, `origin`, `originId`: what a task was made for. Core says origin where one says step   | Plan steps                                              |
| `resultFields` of a task origin: what else a result says, what the agent is told, and what is refused | Checks, and that a task with a failed check is not done |
| `series` and `afterSeries`: tasks that belong together, and the call when all are finished            | Executions                                              |

- Core does not know whether work achieved something. Hyperagentic has measures for that, and other Playbooks choose their own records and views.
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

| Folder                 | What belongs there                                                                                                | May import, besides `application/` and `model/`                 |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `composition/`         | Reads the command line, creates the adapters, and starts a program                                                | `adapters/`, `shared/`, `protocol/`, and each program it starts |
| `commands/`            | What a command does in its own process: sending it to the server, what works without one, and writing an export   | `adapters/`, `shared/`, `protocol/`                             |
| `listener/`            | `atelier listen`, which asks the server for work                                                                  | `shared/`, `protocol/`                                          |
| `web-server/`          | The HTTP and WebSocket server, which also runs the commands and writes their output, and what only it uses        | `adapters/`, `shared/`, `protocol/`                             |
| `web-ui/`              | The React app. Code for one area is in `access/`, `workspace/`, `signals/`, `agents/`, or `extending/`            | `shared/`, `protocol/`, and in `main.tsx` `src/client.ts`       |
| `controller/`          | `atelier controller`, which runs the agents                                                                       | `adapters/`, `shared/`, `protocol/`                             |
| `controller/instance/` | The process of one agent instance, which runs Pi. The controller starts it without importing its code             | `adapters/`, `shared/`, `protocol/`                             |
| `protocol/`            | What the programs tell each other                                                                                 | nothing else                                                    |
| `adapters/`            | What implements the ports, such as persistence and extension loading, the build of the UI, and the embedded files | `shared/`, `protocol/`                                          |
| `shared/`              | Code that several programs use, with no port and no protocol                                                      | `adapters/`, `protocol/`                                        |

A program imports no other program, and `controller/instance/` counts as one of its own. Only `composition/` imports a program, and only with `import()` when it starts it, so that each process loads only what it runs and the server watches no other program. `composition/` imports neither `web-ui/` nor `controller/instance/`, so each of those puts its parts together in its own folder. `adapters/`, `protocol/`, and `shared/` import no program. Where a program covers several areas, they show inside it, such as `web-ui/signals/`. A new program gets a folder of its own, such as `mcp-server/` for an MCP server.

Code that runs in the browser reaches no module of Node. `scripts/build-client.ts` only calls `adapters/build-client.ts`. Only `controller/instance/` loads the agent SDK (`@earendil-works/pi-coding-agent` and `pi-tui`), and other code takes only types from it. The MCP connections that the controller holds, in `adapters/mcp/`, use `@earendil-works/pi-mcp`. The rest of Core knows roles, tasks, and results, not Pi.

Workspace storage is behind the `store` ports of the use cases, which `FilesystemRepository` in `adapters/persistence/` implements. Together they are the type `AtelierRepository`. Model and application code do not read or write workspace files.

What Bun cannot ask Windows for is in `shared/windows.ts`, and nowhere else. It loads nothing before the first call, so other systems load nothing of it. Replace, delete, and read files of the workspace through `Disk`, and not with the functions of Node: on Windows, another program can keep Atelier from a file for a moment, and `Disk` waits for that. Paths that are saved, compared with those of Git, or sent to the browser have `/` on every system.

## Commands and the server

[Installation and commands](../../user/reference/cli.md#the-server-has-to-run) says how commands behave. These rules are about the code.

A command that does one thing and exits is run by the server. `commands/remote.ts` sends its arguments to `POST /api/command` (`protocol/commands.ts`), with the content of a file that `--json` names, and prints what comes back. `web-server/command-route.ts` parses the arguments again with `shared/command-arguments.ts`, and runs the command in `ContentChanges.asCommand`, so that it counts as `cli` and not as `browser`. A new command goes into `web-server/run-command.ts`. It must not read a path that the arguments name, or read the environment or folder of its own process for the caller. Only `commands/without-server.ts` and what `composition/` lists as running on the files open the workspace in a command; `test/architecture.test.ts` checks this. A test that runs a command starts a server with `test/support/server.ts`.

The listener and `export` are clients of the server too, with their own messages in `protocol/`. `listener/` asks `POST /api/listen` again and again, and `web-server/listen-route.ts` does one round of it. It keeps the id of a claim until it has the answer, so that a lost answer gets the same claim. `commands/export.ts` asks `POST /api/export` for the files of the website and writes them. That call names no folder: the server must write to none that a caller names. Neither program reads or writes workspace files, which `test/architecture.test.ts` checks.

Two commands read a workspace themselves, for places where nobody can sign in: `composition/export-site.ts` is `serve --export`, and `composition/drift-of-copy.ts` is `drift --without-server`. They take no lock and save nothing. They run the code of an extension only if somebody allowed it, or if `--allow-extensions` allows it for one export.

The server publishes a local address in `<workspace>/.local/server.json`, and removes it when it ends. Clients verify the workspace reported by `GET /api/server` before using it. The address can be left behind after an abrupt exit; the workspace lock, not the address file, prevents two servers from serving the same workspace. `shared/server.ts` handles discovery, and `shared/code-version.ts` compares hashes and release versions without loading the server's code. Paths of Atelier files in the response are relative to the installation so the same release can be compared across installations. The standalone build embeds those hashes. The controller finds the server in the same way, unless it gets `--port`. `controller/controller-key.ts` checks who the server is before it sends a key. Every call for an agent carries a token of its role, and `web-server/hub.ts` runs it with `asRole`, which checks the permission. A new call from the controller needs this too.

`web-server/server-code.ts` keeps a hash of each file that the server loaded when it started: Atelier, Playbooks, extensions, and what these import. A command then needs none of this code itself. Code that the server reads again while it runs, such as `client.tsx`, `playbook.yaml`, and templates, stops no command, and neither does an extension that nobody allowed yet.

### Changes in an open tab

[What the browser does with a change](../../user/explanation/architecture.md#what-the-browser-does-with-a-change) says what people see. These parts make it so:

| Part                                                     | What it does                                                                                                                           |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `protocol/changes.ts`, `web-server/changes-since.ts`     | The difference between two states. A browser sends the version that it has, and the server keeps the last few.                         |
| `web-ui/one-at-a-time.ts`                                | One refresh at a time, and one more for all changes that came in between.                                                              |
| `web-ui/light-up.ts`                                     | Compares the text on the screen before and after an update, and lights up what is different.                                           |
| `web-ui/scroll-to.ts`                                    | Scrolls to an element, and keeps it in place until somebody scrolls or types. No other code scrolls to a target.                       |
| `protocol/client-version.ts`, `web-ui/client-updates.ts` | The versions of the code, the styles, and the extensions. The server sends them in `client-changed`, and the tab replaces what is new. |

- Keep what did not change the same object. `applyChange` and `keepSame` do so for what comes from the server, and `React.memo` then skips it.
- Do not put something above the content that comes and goes, because it moves the text that somebody reads.
- Two versions of the UI are in one tab for a moment when a new one takes over. Code that changes something outside its React root, such as a listener on `window`, has to undo it when it is unmounted.
- `slugifyHeading` and `headingNamer` in the model name the headings for pages, the documentation, and the search. Do not make an anchor in another way.

`test/real/live-ui.real.ts` checks this in Chrome, because only a browser with a layout can show it.

## Extensions in the programs

No program runs code of an extension that nobody allowed. `readExtensionCode` in `adapters/extensions/extension-code.ts` finds all code of one and calculates its hash, and `shared/extension-approvals.ts` compares that with what the user allowed, which the use case `approve-extensions` saves. Only these places load such code, and each one asks there first:

- `adapters/extensions/workspace-extensions.ts` loads the `server.ts` of an extension for the server.
- `adapters/key-suppliers.ts` loads it for the controller, which asks the server whether it is allowed.
- `adapters/extensions/browser-bundle.ts` builds `client.tsx`.

The hash alone is not enough, because the search for imports can miss one, and a file can change afterwards. So the first two import through `adapters/extensions/run-allowed-code.ts`, a plugin of Bun for the whole process, and `adapters/extensions/build-for-browser.ts` has a plugin of its own for the build. Both read each file themselves, compare its hash, and give Bun these bytes. They refuse a file that is not in the list. A gap in the search is then an error and never runs code.

`test/architecture.test.ts` fails if another file imports a path that is not written out.

`web-server/extension-host.ts` knows the extensions of the running server. After somebody allowed one, it loads that one, and `web-server/server.ts` replaces its app with one that has the new routes. The code for the browser is in the memory of the server and never in a file in the workspace. `client.js` contains no code of extensions.

A test that needs an extension allows it with `test/support/allowed-extensions.ts`, which saves this in a temporary folder and not in your account.

## Areas of the model

`src/model/` has one folder for each area of Core, and the public `index.ts`. Code goes into the folder of the area that it is about, even if the glossary lists its term under another area.

| Folder       | What belongs there                                                                        |
| ------------ | ----------------------------------------------------------------------------------------- |
| `access/`    | Who asks for something, keys, people, permissions, and the rule that says who may do what |
| `workspace/` | Initiatives, pages, records, iterations, drift, page states, and the policies about them  |
| `signals/`   | Signals, tasks and results, comments, threads, awaited records, and the inbox             |
| `agents/`    | Roles and external agents                                                                 |
| `extending/` | The Playbook and extension contract as a whole, and whatever needs several areas for that |

An area may import only the areas above it in this table: `extending/` may import all of them, and `access/` imports none. It imports another area through the `index.ts` of that area, and its own files directly. Each model and application area names its exports in `index.ts`; it does not use `export *` there.

- Each area declares its own part of the Playbook contract, and `extending/` puts the parts together into `Playbook` and `PlaybookBundle`.
- What hands a Playbook something of a higher area is in `extending/`, such as an operation with its context, the check before a record is saved, and a validator with its input.
- Where an area needs something of a higher one, it declares the part that it reads or takes it as input. Search in `workspace/` does this for comments and signals.

## Areas of the application

`src/application/` has the same areas. Each has one folder for each use case, named after what it does:

| Area         | Use cases                                                                                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access/`    | `sign-in`, `manage-keys`, `manage-people`, `authorize`, `prove-server`, `change-signing-key`, `approve-extensions`, `confirm-additions`, `request-access`, `speak-for-roles`, `trust-project`, `check-actors`, `ask-sso`, `use-sso` |
| `workspace/` | `manage-initiatives`, `read-content`, `search`, `save-page`, `delete-pages`, `save-record`, `apply-change-set`, `reconcile`, `archive`, `unarchive`, `check-versions`                                                               |
| `signals/`   | `send-signal`, `comment`, `claim-tasks`, `finish-tasks`, `ask-user`, `manage-inbox`, `read-signals`                                                                                                                                 |
| `agents/`    | `manage-roles`, `route-tasks`, `manage-instances`, `manage-external-agents`, `hold-project-files`, `manage-model-keys`                                                                                                              |
| `extending/` | `load-playbooks`, `list-contributions`, `read-snapshot`, `run-operation`, `validate`                                                                                                                                                |

- The folder of a use case has its code, a `ports/` folder that declares what it needs, and its tests. A port has only the methods that its use case calls. One adapter implements many small ports, so a signature can appear in more than one. A use case imports no port of another use case.
- What spans all areas is in `extending/`, such as a snapshot, the context of an operation, and validation.
- What several use cases of an area share is next to their folders. Other areas import the area through its `index.ts`.
- The areas follow the order of the model. An area gets what it needs from a higher one through a port, which the higher area implements. For example, `save-record` and `apply-change-set` declare the check before a save, and `load-playbooks` implements it.
- `src/infrastructure/shared/atelier.ts` connects the use cases to their adapters. Core programs call the use cases directly.

## People and keys

Who may do what on a machine is not saved in a workspace. `adapters/access/` keeps it in `access.json` in the configuration folder of the account, and nothing else reads or writes that file. The signing key is in the password store.

- A workspace is its folder and a random id in `.atelier/.local/workspace-id`. Another project in the same folder has another id, so nothing of the first one counts for it.
- Every change goes through `KeyRegistry.change`. It holds a lock for all servers of the machine and reads the file again, so look up who asks inside of it, with `requirePerson` or `requireAdmin`.
- A change copies the fields that it does not know, because a newer version of Atelier can have saved them.
- A key says who asks and holds no permissions. `authorize` looks them up each time.
- `shared/access.ts` connects the use cases. Tests give it a folder and a password store of their own.

`bun scripts/try-atelier.ts` builds a program whose configuration folder, folder of Pi, and password store are in one temporary folder. Use it to try out a change by hand. `check-agents-binary.ts` and `compare-agent-models.ts` build one too, but without a password store. A released program has no option for this.

### The gate

Every way into the server goes through `web-server/gate.ts`, which finds out who holds the key and checks what they may do before anything runs. `web-server/needs.ts` has what everything needs:

- A route has it next to its handler, as in `own.post("/pages", needs("write"), ...)`. A route of a Playbook or an extension without it gets `read` or `send-work` when it is mounted.
- An operation has it in `permission`. Each operation has a route of its own, because each one needs something else.
- Commands, WebSockets, and the messages of the browser have it in tables. A new command does not compile without an entry.

A key also counts for some initiatives only. So the gate always checks a need together with the initiative that it is about, and an initiative that somebody may not see is not found for them.

`web-server/socket-gate.ts` does the same for WebSockets. A browser cannot send a header with them, so the first message is the key, and each later message looks it up again. When a key ends, or may do less than before, it closes the connections that need more. `web-server/key-watch.ts` notices such a change, also one that another server of the account made.

`web-server/own-addresses.ts` runs before the gate. It listens on `127.0.0.1` and `[::1]`, and on the address of `--listen-address`. It refuses hosts other than the names of this machine and the one of `--public-address`, and other websites. For a route, everything that comes to the public address has that address, with `https`.

### Signing in

- `composition/serve.ts` starts the server and gives the first link. In a terminal it prints the link. Without one, somebody else may read the output, so `adapters/open-browser.ts` opens the link through a file that only the account can read.
- `web-server/sign-in-links.ts` makes links, and `web-server/sign-in-routes.ts` swaps the code of a link for a key. Looking at a link does not use it up.
- `web-ui/access/session.ts` keeps the key in the storage of the browser. It adds the key to each `fetch` that goes to the server, so the browser code of Playbooks and extensions needs to do nothing. `connect` there sends it over a WebSocket.
- `web-ui/access/AdminOnly.tsx` disables what only an admin can change, and `mayDo` in `web-ui/access/may-do.ts` says whether to show a control at all. This only helps people, and the gate is what refuses.
- `model/access/holders.ts` is the only place that decides what a person may do now, whether an admin named them here or an extension signed them in. It never asks the extension itself. `application/access/ask-sso/` asks before, outside of the lock of the registry, and keeps the answers for a short time. Call `refresh` before a rule about somebody runs.
- An extension that signs people in can say yes, no, or nothing. For "nothing", the gate answers with 503 and not with 401, so that a browser keeps its key, and a task stays ready without a mark.
- `web-server/sso-routes.ts` has the addresses for signing in with an extension, and `web-server/sso-extensions.ts` finds the extensions that can do it.
- `web-server/roles-of-initiatives.ts` tells the access area what the files of roles in all initiatives say.
- What an extension adds to a permission catalog counts only for whom an admin confirmed it. `additions.ts` in the model decides this, so ask `gate.catalogFor` or `confirmAdditions.catalog` and not the registry of Playbooks.
- `adapters/account.ts` has the home folder of the account. Do not call `userInfo` elsewhere, because Bun takes it from `HOME` if the user has no account.
- `adapters/secret-store.ts` tells a missing password store from one that does not open. Without a terminal it finds the store through the account and not through variables, because an agent that starts `serve` could change those.

A command, the listener, and `export` get a `Connection` from `shared/find-connection.ts`, which is the server with the key that may go there, and ask through `askWith` in `shared/connection.ts`.

- `shared/server.ts` asks every server for a proof. The connection finds a login only by the signing key and workspace that the server proved, so another program on the same port gets none. `askWith` sends nothing to a server that proved nothing, also no command without a key.
- `adapters/access/logins.ts` keeps the logins. No other file reads or saves them.
- `commands/auth/` has the commands. `web-server/key-routes.ts` answers them, and `web-ui/access/AllowScreen.tsx` is where a person types the code.

What got through the gate is still limited while it runs. The gate gives the rights of the caller to `ContentChanges`, which keeps them until the route or command ends:

- `Atelier`, which routes of a Playbook or an extension use, and the context of an operation call `checkSave` before they save anything. This needs `write`, or a collection in the `saves` of the route or operation. What Core saves by itself, such as the status of a task, is not checked.
- Rules for records get `mayDecide`. The embedded Playbook uses it to refuse an approval or an answer that somebody without `decide` puts into a record.
- Lists of initiatives, the snapshot, and live events have only the initiatives that the caller can see. So give an event the initiatives that it is about. An event without one goes only to those who can see all of them.
- The state of the agents has no commands and no finished tasks for somebody without `see-output`.

Who did something is an `ActorRef`. It comes from the key and never from what a client sends.

- `application/signals/senders.ts` decides who a new task is from, and whether everybody behind a task may still send work. Sending marks a task that may not run yet, and claiming checks it again. A task without a sender waits, unless it has `beforeLogin`.
- `application/access/check-actors/` says whether what somebody did earlier still counts. A key that ran out or was logged out makes no difference there, and one that somebody ended does. The gate asks for a key that works now, so do not use one for the other.
- `web-server/hub.ts` remembers who typed in each console. The controller cannot say who that was, so without a name it can neither answer nor send a message.

Without a caller, as in a timer or a library, nothing of this is checked. `test/caller-rights.test.ts` tests it.

The server keeps keys and people in the account, and nothing in a released program changes that. `login` in `startServer` and `createAppWithExtensions` names another place, for tests and for `bun scripts/try-atelier.ts`. `serverWithLogin` in `test/support/server.ts` gives a test a server and a key of each kind. `test/gate.test.ts` fails on a route without a need.

## Areas of the embedded Playbook

`src/playbooks/hyperagentic/` has its own `model/`, `application/`, and `infrastructure/`, with the same rules between the layers as Core. In `model/` and `application/`, an area may import the areas above it through their `index.ts` files:

| Area         | Model                                             | Application                                                                                              |
| ------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `decisions/` | Decisions, approvals, topics, questions           | `incorporate-decision`, `request-decision-task`, `decide`, `answer-question`                             |
| `plans/`     | Plans, steps, checks, reviews                     | `execute-plan`, `finish-step`, `edit-plan`                                                               |
| `impact/`    | Measures, goals, results                          | `update-impact`, `record-result`                                                                         |
| `grilling/`  | Grillings, rounds, fresh checks                   | `start-grilling`, `save-round`, `continue-grilling`, `stop-grilling`                                     |
| `chains/`    | Problems, chains, sources, page states            | `list-chains`, `close-gap`, `archive-chains`, `unarchive-chains`, `delete-with-pages`, `read-start-page` |
| `tests/`     | The test pyramid, its layers, and what to look at | `import-tests`, `describe-tests`, `show-tests`, `request-tests-task`                                     |
| `playbook/`  | Puts the areas together                           | Assembles the Playbook; no use cases of its own                                                          |

- `playbook/` is for the Playbook what `extending/` is for Core: its templates, schemas, validators, policies, roles, collections, upgrades, and id. A large file of these is divided by area.
- Use cases declare their own ports, as in Core. A lower area that needs a higher one takes it through a port or as input. For example, answering a question lets grilling resume a round.
- `model/` and `application/` import Core only through `software-atelier/model` and `software-atelier/application`, and never one of its areas. They import no React or Hono. A file there has fewer than 800 lines.
- What needs React or Hono, or imports `infrastructure/`, is in `infrastructure/`, also if it puts things together.

The embedded Playbook has two infrastructure programs. Neither imports the other. The top of the Playbook holds only its layers and any entry files.

| Program                      | Entry and area code                                                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `infrastructure/web-ui/`     | The client build loads `client.tsx`, which registers blocks, placeholders, and views from their areas. For example, questions are in `decisions/`, and the executable plan is in `plans/`. |
| `infrastructure/web-server/` | `playbook.ts` attaches `server.ts` to the server bundle. Each area's Hono routes call the Playbook's use cases. `server.ts` wires the ports that connect those use cases across areas.     |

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
- `test/docs.test.ts` checks the glossary page, links between documentation pages, and the examples in the guides. `test/tutorial.test.ts` follows the tutorial.
- `bun scripts/try-archive.ts [--workspace <dir>]` checks on a copy of a workspace that an archived chain comes back whole. It brings the newest one that had everything back, archives it, and brings it back again, and prints what is different. It starts no server and never changes the original.
- `bun scripts/measure-tests.ts <initiative>` runs all tests and prints what the view **Tests** of our own workspace shows. Save it with `import-tests`, and describe new files with `describe-tests`.

### Write a test that is fast

All tests together take a few seconds, and it should stay that way. A test checks the **contract** of a part: what the part promises to whoever uses it. It sends a request, a message, or a command to that part, in the process of the test. Choose the lowest layer that has the rule.

`bun run test` starts no program, opens no connection, and writes no file. `bunfig.toml` loads `test/support/only-memory.ts` first. With it, a program that a test starts is not found, every connection stays in memory, and the clock stands still. A test fails if it writes to the real disk, or reads anything there but this repository and its packages. What depends on the machine is behind an interface, and a test gives the code something else:

| What                                 | Interface                                              | In a test                                                                                                      |
| ------------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| The files of a workspace             | `Disk` in `adapters/persistence/disk.ts`               | `newWorkspace()` of `test/support/workspace.ts` keeps them in memory, on `testDisk`.                           |
| People, keys, and logins             | `disk` of `Machine` in `shared/machine.ts`             | `testMachine()` of `test/support/access.ts` keeps them in memory. A test never touches your own account.       |
| Requests and sockets                 | `fetch`, `WebSocket`, `Bun.serve`                      | `test/support/memory-network.ts` replaces them for all tests.                                                  |
| Waiting, and work that repeats       | `Timers` in `shared/timers.ts`                         | `testTimers()` of `test/support/timers.ts`. The time moves only with `moveOn`.                                 |
| What a command gets from its process | `Program` in `shared/program.ts`                       | `runHere` and `startHere` of `test/support/program.ts` run a command in the process of the test.               |
| The build of browser code            | `build` of `Machine` in `shared/machine.ts`            | `playedBuild` of `test/support/played-build.ts`, which `MACHINE` has already                                   |
| The process of an agent              | `StartInstance` in `controller/`                       | `piInstances` of `test/support/agent-harness.ts` runs the real Pi in the process of the test.                  |
| The browser of a person              | `Page` in `web-ui/Page.tsx`                            | `openBrowser` of `test/support/browser.ts` draws the whole app and clicks in it, against a server of the test. |
| The shell of an agent                | `BashOperations` of Pi                                 | `playedShell()` of `test/support/played-shell.ts`. The test says what a command prints, and when it ends.      |
| What changed in the project          | `ChangeTracker`                                        | `playedChanges()` of `test/support/played-changes.ts`                                                          |
| Processes that use a workspace       | `Processes` in `adapters/handoff/workspace-writers.ts` | A list in the test                                                                                             |

- Wait with `until` for something that happens. Use `aMoment` before you check that nothing happened. Both are in `test/support/turns.ts` and count turns of the event loop, not time. Use `Bun.sleep` only for what has a clock of its own, such as the console of Pi or the system that watches a folder.
- Every test starts at the same time, and the clock stands still. Two things that a test does one after the other have the same time, so move it with `moveTime` of `test/support/clock.ts` where the order or the age counts. The next test starts at the usual time again. `performance.now()` and the timers of Bun are still the real ones.
- An extension of a test is in memory too. Bun loads its server code from there through `run-allowed-code.ts`, so the code really runs. It can say so in `globalThis`, and needs no file for that.
- `bun run test` runs several files at once in one process for each CPU core, and the files of one process share their modules. Put back what a test changes for the whole process, such as an environment variable.

### Check what is outside of Atelier

The tests in `test/real/` use the real thing: processes, signals, Git, the shell, the password store, the disk, and the network. They run with `bun run test:real`, or only some with `bun run test:real test/real/disk.real.ts`. The command gives them one temporary folder for everything, and deletes it at the end.

- After Back or a link, the UI holds its place for up to 3 seconds, until somebody uses the wheel, a key, or a touch. Send such an event before a test in Chrome scrolls with a script.
- Add one only for what the real thing alone can show. Do not repeat a rule there that a test in memory has.
- If a test plays something, one in `test/real/` has to show that the real one does the same. `disk.real.ts` and `network.real.ts` run the same steps with both. `commands.real.ts` does so for the shell, and `secret-store.real.ts` for the password store. Only the model service needs a key. `bun run check:models` asks the real one and saves its answers in `test/real-model-service.json`, and `model-service.test.ts` compares the played one with them.

`bun run check:binary` builds the program and uses it as a user does. It also opens the UI in Chrome, which shows that the built browser code starts there without an error.

### Checks

Run these checks before you finish a change:

```bash
bun run check
bun run typecheck
bun run test
bun run test:real
```

CI also runs `bun run check:binary` and `bun run export:pages`. The [release guide](../how-to/releasing.md) has the complete verification list.

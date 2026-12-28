# CLI and installation reference

## Installation

Choose the distribution that fits how you run Atelier.

| Method             | Command                                                                                       | Requires Bun? | Supports workspace extensions?       |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------- | ------------------------------------ |
| mise (binary)      | `mise use -g github:fardjad/software-atelier`                                                 | No            | Yes (built-in runtime + Tailwind v4) |
| mise (npm)         | `mise use -g npm:software-atelier`                                                            | Yes           | Yes                                  |
| Standalone binary  | Download archive from [GitHub Releases](https://github.com/fardjad/software-atelier/releases) | No            | Yes (built-in runtime + Tailwind v4) |
| Bun global CLI     | `bun add -g software-atelier`                                                                 | Yes (>= 1.2)  | Yes                                  |
| Bun one-off        | `bunx software-atelier --help`                                                                | Yes (>= 1.2)  | Yes                                  |
| Library dependency | `bun add software-atelier`                                                                    | Yes (>= 1.2)  | Yes                                  |

### Standalone binary targets

Every GitHub Release publishes precompiled archives and `checksums.txt` for:

- `darwin-arm64` (Apple Silicon macOS), `.tar.gz`
- `darwin-x64` (Intel macOS), `.tar.gz`
- `linux-arm64`, `.tar.gz`
- `linux-x64`, `.tar.gz`
- `windows-arm64`, `.zip`
- `windows-x64`, `.zip`

The program contains everything that built-in agents need, and starts a copy of itself for each instance. It ignores the `.env` files and the `bunfig.toml` of your project.

## Environment variables

| Variable            | Default    | Description                                     |
| ------------------- | ---------- | ----------------------------------------------- |
| `ATELIER_WORKSPACE` | `.atelier` | Overrides the default workspace directory path. |

## Global options

| Flag            | Description                                                 |
| --------------- | ----------------------------------------------------------- |
| `--skill`       | Print the embedded agent instructions (`SKILL.md`) and exit |
| `--version, -V` | Print package name and version                              |
| `--help, -h`    | Print CLI usage                                             |

## Core workspace commands

| Command                      | Purpose                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `serve`                      | Start the local HTTP server (`--workspace`, `--port`, `--self-dev`)                                                                                                                                                                                                                                                                                                                   |
| `listen`                     | Wait for human signals and print JSON (`--agent <id>` and `--initiative <id>` are required, `--name`, `--role <role>`, `--workspace`, `--target workspace\|self-dev`, `--once`, `--claim-for <minutes>`)                                                                                                                                                                              |
| `finish <task-id>...`        | Save the result of one or more tasks (`--claim`, `--as done\|failed\|skipped` with `--summary` and optionally `--next` for the agent that continues, `--check <number>=passed\|failed\|not-run` for each check of the task, and `--about <step-id>` for a step that has to be done again, or `--waits-for questions/<id>`, which you can repeat for several questions, `--workspace`) |
| `result list [<step-id>]`    | Print one line for each plan step, or only for related and running ones (`--format json`, `--workspace`)                                                                                                                                                                                                                                                                              |
| `result get <step-id>`       | Print what came of a plan step, or what changed (`--changes`, `--file <name>`, `--workspace`)                                                                                                                                                                                                                                                                                         |
| `signal finish <signal-id>`  | Finish everything that is left in a signal as done. Rejected if `--claim` is no longer valid (`--summary`, `--claim`, `--verbose`, `--workspace`)                                                                                                                                                                                                                                     |
| `signal renew <signal-id>`   | Extend a claim, also one that ran out if no other agent has the work yet (`--claim`, `--claim-for <minutes>`, `--workspace`)                                                                                                                                                                                                                                                          |
| `signal release <signal-id>` | Return a claimed signal to the queue (`--claim`, `--workspace`)                                                                                                                                                                                                                                                                                                                       |
| `init`                       | Create the first initiative of a workspace (`--title` is required, `--id`, `--goal`, `--playbook`, `--workspace`)                                                                                                                                                                                                                                                                     |
| `initiative update`          | Update initiative metadata or enabled phases (`--title`, `--goal`, `--phases p1,p2`, `--workspace`)                                                                                                                                                                                                                                                                                   |
| `playbook list`              | List registered Playbooks (`--workspace`)                                                                                                                                                                                                                                                                                                                                             |
| `initiative list`            | List all initiatives in the workspace, and those that cannot be used, with the reason (`--workspace`)                                                                                                                                                                                                                                                                                 |
| `initiative create`          | Create another initiative (`--title` is required, `--id`, `--goal`, `--playbook`, `--workspace`)                                                                                                                                                                                                                                                                                      |
| `initiative get`             | Print everything about the initiative as JSON, which can be long (`--workspace`)                                                                                                                                                                                                                                                                                                      |
| `initiative open`            | Open another initiative (`--id`, `--workspace`)                                                                                                                                                                                                                                                                                                                                       |
| `page scaffold`              | Create seed pages from Playbook templates (`--phase`, `--workspace`)                                                                                                                                                                                                                                                                                                                  |

## Page commands

All write commands return compact JSON acknowledgements by default. Pass `--verbose` when you need the full persisted object.

Pages and records have a `revision`, returned by reads and write acknowledgments. Pass it back with `--if-revision` to reject the write if the content changed since you read it.

A signal claim lasts 30 minutes unless `listen --claim-for` sets another duration. An expired claim is offered again.

`listen --initiative` sets the initiative whose work the agent gets. `initiative list` shows the ids. If the initiative is not here, because the workspace is still empty or you switched to another branch, the listener says so and waits for it.

The id of an initiative is the name of its folder. It has lowercase letters, digits, and single hyphens between them, and at most 50 characters. Without `--id`, it is made from the title. If another initiative has that id, the command fails, and you choose one with `--id`. A new title does not change the id.

In a workspace without an initiative, you can start the web app and a listener, list initiatives and Playbooks, and create an initiative. All other commands fail there, and nothing creates one by itself.

`listen --agent` says who listens, for example `claude-code`. The id has lowercase letters, digits, dots, and dashes, and it cannot be the name of a role. `--name` is what the browser shows. Repeat `--role` for each role that the agent takes, such as `reviewer`. Without it, the agent takes all of them. `atelier role list` shows the roles, and `atelier agent list` the agents that listened before.

| Command                      | Purpose                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `outline`                    | Print a compact (<3 KB) initiative map of phases, pages, and collection counts (`--workspace`)                                                                                              |
| `artifact get <artifact-id>` | Print focused context for a page or record (`--workspace`)                                                                                                                                  |
| `page list`                  | List pages, optionally filtered by phase (`--phase`, `--workspace`)                                                                                                                         |
| `page get <slug>`            | Read one page as JSON (`--no-guidance`, `--workspace`)                                                                                                                                      |
| `page upsert`                | Create or replace a Markdown page (`--slug`, `--phase`, `--title`, `--type`, `--order`, `--parent`, `--depends-on a,b`, `--summary`, `--body`, `--if-revision`, `--verbose`, `--workspace`) |
| `page patch <slug>`          | Apply targeted Markdown updates (`--section <heading> --replace <text>`, `--find <old> --replace <new>`, or atomic `--json <hunks>`, `--if-revision`, `--verbose`, `--workspace`)           |
| `page delete`                | Delete a page by slug (`--slug`, `--workspace`)                                                                                                                                             |

`page patch --section <heading> --replace <text>` replaces the text under a heading. Add `--append` to keep the existing text and add to it. With `--json`, pass an array of edits that are applied together: `{"find": "...", "replace": "..."}`, `{"section": "...", "body": "..."}`, or `{"section": "...", "append": "..."}`.

`serve` is for local use only. It has no login, listens on `127.0.0.1`, and rejects requests from other websites. See [Local use only](../../../SECURITY.md#local-use-only).

`serve --self-dev` is for working on Atelier itself. It builds the client from source, and saving a file under `src/` rebuilds it and reloads open browser tabs.

## Commands of Playbooks and extensions

Each Playbook and each extension has a command with its id. It reaches everything that the Playbook or the extension registers. The embedded Playbook has the id `hyperagentic`, so its commands start with `atelier hyperagentic`.

| Command                                        | Purpose                                                                                                                          |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `hyperagentic --help`                          | List its collections, operations, phases, and commands                                                                           |
| `hyperagentic record list <collection>`        | List the records of a collection (`--phase`, `--verbose`, `--workspace`)                                                         |
| `hyperagentic record get <collection> <id>`    | Read one record (`--workspace`)                                                                                                  |
| `hyperagentic record upsert <collection>`      | Create or update a record (`--id`, `--json <path-or-json>`, `--if-revision`, `--verbose`, `--workspace`)                         |
| `hyperagentic record delete <collection> <id>` | Delete a record (`--workspace`)                                                                                                  |
| `hyperagentic template list`                   | List its page templates (`--workspace`)                                                                                          |
| `hyperagentic phase list`                      | List its phases (`--workspace`)                                                                                                  |
| `hyperagentic <operation>`                     | Run one of its operations (`--json <path-or-json>`, `--workspace`). With `--help`, print its input and its result as JSON Schema |

The collections of the embedded Playbook are `decisions`, `questions`, `grillings`, `glossary`, `diagrams`, `sources`, `plan`, and `report`. `plan` and `report` have only one record, so you can leave out its id: `atelier hyperagentic record get plan`.

The command fails if the initiative uses another Playbook, and names the right one. The command of an extension that adds to a Playbook works in every initiative that uses this Playbook. Commands for pages and records in general, such as `artifact get`, `reconcile`, and `search`, belong to Core and work on both.

An id cannot be the name of a command of Core, such as `page`. An extension with such an id is not loaded, and Atelier says why.

A new decision without an `--id` gets one from its title: "Retry a payment twice" becomes `retry-a-payment-twice`. If a decision has that id already, the command fails, and you choose another one with `--id`. The id stays when the title changes.

A new decision has the status `proposed`. Saving it as `accepted` needs an `approval` that links to a comment from you, a question you answered, or a quote of your message. Changing the verdict of an accepted decision needs a new approval. You can also accept a decision in the browser. Atelier cannot check a quote, or an answer that was given through the CLI, so the browser marks those for you to judge. Decisions that were accepted before this rule stay accepted. You can confirm any of these in the browser.

If a decision no longer applies, save it with the status `replaced` and `"replacement": {"by": ["<decision-id>"], "approval": {...}}`, or with a `reason` instead of `by`.

## Operation commands

An operation does a complete piece of work in one call. Everything is checked before the first change is saved. `operation` is for the operations of Core. Those of a Playbook or an extension are in its own command.

| Command                     | Purpose                                                       |
| --------------------------- | ------------------------------------------------------------- |
| `operation list`            | List the operations of Core (`--workspace`)                   |
| `operation describe <name>` | Print its input and its result as JSON Schema (`--workspace`) |
| `operation run <name>`      | Run it (`--json <path-or-json>`, `--workspace`)               |

| Operation               | Command                                      | What it does                                                                                                  |
| ----------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `apply-change-set`      | `atelier operation run apply-change-set`     | Edits several pages and records together                                                                      |
| `incorporate-decision`  | `atelier hyperagentic incorporate-decision`  | Applies an accepted decision to the pages you list, links them to it, and aligns them with that decision only |
| `request-decision-task` | `atelier hyperagentic request-decision-task` | Sends a task to apply an accepted decision, for an agent that should leave the affected pages to another one  |

If the result contains `conflicts`, nothing was saved and the command fails. Each conflict names the artifact and, if it changed, its current revision.

## Agent commands

Atelier has built-in agents. Each one runs a role, which the Playbook defines. These commands run them, show them, and change what they may use.

| Command                          | Purpose                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `controller`                     | Run the agents of one initiative until you press Ctrl+C (`--initiative <id>`, `--port`)              |
| `role list`                      | List the roles (`--format json`, `--workspace`)                                                      |
| `agent list`                     | List your own agents that listen or have listened, with their roles (`--format json`, `--workspace`) |
| `role tools [<role>,...\|all]`   | List the skills, MCP servers, and tools of roles, and which are on (`--format json`, `--workspace`)  |
| `role set-tools <role>,...\|all` | Turn them on or off (`--disable <name>,...`, `--enable <name>,...`, `--format json`, `--workspace`)  |

A controller connects to the web app, which has to run on the same machine, and does not open the workspace itself. Each initiative can have one. If the web app restarts, the controller connects again. If it stays away, the agents pause before somebody else could get their tasks. When the controller stops, its unfinished tasks are available again.

Each instance of a role is a process of its own, which runs [Pi](https://github.com/earendil-works/pi). It works in the folder of your project, and its commands run with your rights. Everything that it starts ends with its task, also servers in the background. If a task that edits project files ends early, nothing is reverted. The next agent that edits files learns which ones were changed. On Windows, a command that the agent left running in the background is not found and keeps running.

The names are `skill:<skill>`, `mcp:<server>`, and `mcp:<server>/<tool>`, and a `*` matches anything. What you disable applies first, so this lets the researcher only read from a server called `docs`:

```sh
atelier role set-tools researcher --disable mcp:docs --enable "mcp:docs/get_*"
```

If a name matches nothing, the command changes nothing and fails. A server without a choice of tools offers all of them, including ones that it adds later.

The settings of each role are saved in `initiatives/<id>/roles/<role>.json` in the workspace, which you can share through Git. Your own model and thinking level stay on your machine, in `.local/agents/personal.json`, and take priority. You change all of them in the browser, under Agents, Settings, which also shows the skills and MCP servers that were found and what could not be read. A change applies from the next task on, except for a higher cost limit, which applies right away.

You can type to an agent in its console in the browser. What you type while it works changes its current tasks, and with Alt+Enter it waits until they are done. If the agent has nothing to do, your message is a new task that knows what was said before, until you type `/clear` or the agent gets another task. Esc stops it. If an agent needs something from you, it asks a question. You can answer in its console or on the page with the open questions, whichever is easier, and the agent then continues. Until then, it keeps the project files and the page that it is changing, and other tasks that need them say what they wait for. Research goes on. Pages that it cannot finish yet show the question. If the instance ends in the meantime, both become free, and another instance continues once you answer. An agent can accept a decision if you tell it to, and the decision then shows your message.

Agents get the instructions of the project, such as its `AGENTS.md`, and the skills and MCP servers from your setup of Pi: `~/.agents/skills/`, `~/.pi/agent/skills/`, and `~/.pi/agent/mcp.json`. A project can bring its own in `.agents/skills/`, `.pi/skills/`, and `.pi/mcp.json`. They can run programs, so the controller asks once whether you trust the project, in the browser and in its terminal. Your answer is saved in `~/.config/atelier/trusted-projects.json`, outside the project. The settings of a role can turn off skills, servers, and single tools. Agents do not load your other settings, extensions, or logins of Pi. MCP servers from your own setup start in the folder of the project, as in Pi, so a server that runs with `bun` or `npx` reads the configuration of the project.

You sign in to MCP servers in the browser, under Agents, Connections, once for all agents of the initiative. The page also shows which servers work and which tools they have. The logins are kept in the password store of your system. An instance gets the current token of a server and never what renews it, and your logins for Pi are not used. Atelier registers itself with each service as "Atelier". If a service does not allow that, set `oauth.clientId` for the server in `mcp.json`.

A reload makes an instance load skills, MCP servers, and instructions again, and its conversation stays. A restart replaces its process, with the current settings and an empty context. You can do both for one instance, for all instances of a role, or for all of them. A working instance does it after its task, or you choose to restart it now, which stops the task. Changed settings of a role reload its instances by themselves. If you turn its shell on or off, they restart.

The file tools of agents refuse to open `.env` files, except templates such as `.env.example`, and the instructions tell agents not to read them. An agent with a shell can still do it.

Bun loads the `.env` files and the `bunfig.toml` of the folder where it starts, and a `bunfig.toml` can run code. The installed `atelier` program turns that off. If you start `src/bin.ts` with `bun` yourself, add the options, because the controller refuses to start without them:

```sh
bun --no-env-file --config=/dev/null src/bin.ts controller --initiative <id>
```

A Self-Dev comment goes to the implementer, which changes the source of Atelier itself. If the web app does not come back after such a change, the controller lists the changed files in its terminal, so that you can repair them. The controller and its instances keep the code that they started with, and the browser tells you when to restart them.

Each role has a minimum and a maximum number of instances in its settings. When a task arrives and all instances are in use, another one starts, up to the maximum. Further tasks wait in line, and the Agents screen says why. An instance above the minimum stops when it was idle for the time in the settings. You can also start one or shut one down. An instance that waits for your answer counts toward the maximum.

You can reply to a comment. With Auto, a reply goes to the role or agent that handled the thread last. If one of its instances still has the conversation in its context, it continues there and learns which pages and records changed since then. An instance keeps the conversation for the idle time in the settings of its role, unless another task needs the instance. Otherwise the task starts with an empty context and gets the earlier comments with their results. Changing the model or the instructions of a role also empties the context. Comments about the same page that you send together go to one instance, and each gets its own result.

Agents can send the researcher with a question, for example which tests fail. The researcher runs the commands in its own context with its own model, so only a short answer reaches the agent that asked. Its cost counts toward the task of that agent. A sent researcher starts even if the maximum is reached. If it cannot work, the agent learns why and goes on without it. When you stop the agent, its researcher stops as well.

When you execute a plan and agents share its steps, Atelier sends one more task to the editor once no step is unfinished. The editor has the checks of the plan run and submits the build report, which also says what is left. A single step that you run creates no report. If you try a step again, it still belongs to its execution, so a new report follows. If your own agent does the whole plan, it submits the report itself.

An agent checks the acceptance criteria of a step before it finishes the step, and reports each result. A step with a failed check cannot be finished as done, and a criterion that nobody reported is shown as not run. Before an agent runs checks, it takes the project files, so that nobody changes them in the meantime. If a review finds a problem in an earlier step, the review fails, and the steps after it do not start. A button on the plan page then sends the findings to that step. Afterwards the review runs again, and the rest of the plan follows.

Agents commit only if the project or you tell them to. They are told to add only the files of their task, by name, and only one agent commits at a time. A `git add` or `git commit` that you run yourself is not coordinated with them.

If two tasks are about the same page or record, the second one waits until the first is finished, and then starts with what the first one changed and why. Agents always send the revision that they read, so a change to an older revision is rejected and nobody's work is overwritten. If your tasks contradict each other, agents are told to ask you which one counts.

If a decision changes while an agent applies it, Atelier refuses the next save of that agent, closes the task, and sends a new one for the new version. The new task also names the pages that were already changed.

Atelier records the tokens and the cost of every request to a model, and shows them for each role, each task, and the initiative under Costs. These numbers stay on your machine, in `.atelier/.local/agents/usage/`. If the service does not say what a request cost, the cost comes from its price list, so it can differ from your invoice. Without a price, the cost is unknown.

Each agent has a limit for what one task may cost. The agent stops there and asks you, and it continues when you allow more in its console or in the settings. You can also set a limit for each day under Costs, which is off until you enter an amount. When it is reached, running tasks finish, and no new task starts until you allow more or the next day begins on the clock of your machine. This includes messages in a console. Atelier checks limits between requests, so one large request can go over a limit, and unknown costs do not count.

What the agents did also stays on your machine, in `.local/agents/runs`, and Git ignores it. The web app shows it for the last 200 tasks of an initiative. It contains the output of commands, so it can also contain what those printed. Atelier only removes the key for the models from it.

### Access to models

Enter the key and its address in the browser, under **Agents > Connections**. The controller keeps them in the password store of your system, separately for each initiative, and for each agent that has its own key. A key is only sent to the address that you entered it for, so you have to enter it again if you change the address.

On a machine without a password store, set `ATELIER_MODEL_KEY` before you start the controller. It contains the key, or an address and a key with a space between them. It applies to the initiative that you start the controller for. What you enter in the browser is then forgotten when the controller stops.

Atelier does not use other keys that are set in your terminal, such as `OPENROUTER_API_KEY`, or logins from Pi. An extension can [supply the key](../how-to/extend-atelier.md#keys-for-models-serverts) instead.

An unknown command fails and points to `atelier --help`, which lists all commands, and to `atelier --skill`, which prints the instructions for agents.

## Archive, impact, alignment, and search commands

| Command           | Purpose                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iteration close` | Archive settled pages and Playbook collection snapshots into Iteration History (`--summary`, `--workspace`)                                                                                                     |
| `iteration list`  | List archived iterations (`--workspace`)                                                                                                                                                                        |
| `impact get`      | Print the evaluated impact report (`--workspace`)                                                                                                                                                               |
| `impact save`     | Save recorded impact measures (`--json <path-or-json>`, `--verbose`, `--workspace`)                                                                                                                             |
| `drift`           | List drifted pages and records (`--all` for full graph, `--workspace`)                                                                                                                                          |
| `reconcile`       | Mark verified artifacts as reconciled (`--id id1,id2`, `--verbose`, `--workspace`)                                                                                                                              |
| `validate`        | Validate links, embeds, cycles, Mermaid syntax, and Playbook validators (`--strict`, `--format json`, `--workspace`)                                                                                            |
| `search <query>`  | Search repo `docs/`, pages, archived iterations, and Playbook collections (`--scope all\|docs\|workspace`, `--path`, `--phase`, `--page`, `--tree`, `--collection`, `--kind`, `--limit`, `--format json\|text`) |
| `export`          | Build a read-only static HTML bundle (`--out <dir>`, `--workspace`)                                                                                                                                             |

If the data of the workspace is older than Atelier, every command that opens it stops with exit code 1 and prints instructions for your coding agent. See [Upgrades](../explanation/architecture.md#upgrades).

Saving a page or record does not clear its drifted mark. Run `reconcile` after you checked it, or use an operation that does this.

`validate` warns about an accepted decision that no page links to, so a workspace that passed `validate --strict` before can fail after an update. Link the decision with `incorporate-decision`, or save it with `"affectsNoPage": true` and give the reason in its rationale. A decision that only belongs to a closed iteration causes no warning.

Run `atelier --help` for the complete flag summary.

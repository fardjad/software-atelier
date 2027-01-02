# How built-in agents behave

Atelier has agents of its own. Core runs them, and the Playbook of the initiative defines most of their roles. [Run built-in agents](../how-to/run-agents.md) shows how to start and use them. This page has the details.

## The controller and its instances

The controller runs the agents of one initiative. It connects to the Atelier server, which has to run on the same machine. Each initiative can have one controller. If the server restarts, the controller connects again. If the server stays away, the agents pause before somebody else could get their tasks. When the controller stops, its unfinished tasks are available again.

Each instance of a role is a process of its own, which runs [Pi](https://github.com/earendil-works/pi). It works in the folder of your project, and its commands run with your rights. Everything that it starts ends with its task, also servers in the background. MCP servers stay until the instance ends. On Windows, a program that an agent starts through WMI, such as with `Invoke-CimMethod`, does not belong to the instance and keeps running.

Each role has a minimum and a maximum number of instances in its settings. When a task arrives and all instances are in use, another one starts, up to the maximum. Further tasks wait in line, and the Agents screen says why. An instance above the minimum stops when it was idle for the time in the settings. You can also start one or shut one down. An instance that waits for your answer counts toward the maximum.

## Settings of a role

The settings of each role are saved in `initiatives/<id>/roles/<role>.json` in the workspace, which you can share through Git. Your own model and thinking level stay on your machine, in `.local/agents/personal.json`, and take priority. The [extensions of Pi](#extensions-of-pi) that you turned on are saved only there. You change all of them in the browser, under **Agents > Settings**. A change applies from the next task on, except for a higher cost limit, which applies right away.

A reload makes an instance load skills, MCP servers, and instructions again, and its context stays. A restart replaces its process, with the current settings and an empty context. You can do both for one instance, for all instances of a role, or for all of them. A working instance does it after its task, or you choose to restart it now, which stops the task. Changed settings of a role reload its instances by themselves. If you turn its shell or an extension of Pi on or off, they restart.

## What a role may do

Each role has permissions, as people and keys do. They decide what its instances may do in Atelier, in one initiative. **Agents > Settings** shows them for each role, and an admin can change them, [in the same way as for people](../how-to/manage-keys-and-people.md#choose-what-somebody-may-do). A change counts at once, also for an agent that works.

| Role                             | What it may do at first                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------- |
| Assistant, architect, and editor | Read, comment, change pages and records, decide, send work, see consoles, and take tasks |
| All others                       | Read, comment, and change pages and records                                              |

The assistant, the architect, and the editor can decide because they record what you decided, and send the task that follows from it. A decision still needs [your approval](#work-of-the-embedded-playbook).

**Changes from others wait.** What a role may do is saved with its other settings, in a file that you share through Git. If a `git pull` brings a file that lets a role do more, this waits until an admin on your machine allows it under **Agents > Settings**. If the file takes something away, that counts at once.

**New permissions of an extension wait too.** No role has them before an admin [confirms who gets them](../how-to/manage-keys-and-people.md#say-who-gets-the-permissions-of-an-extension).

**The shell can be blocked.** A shell runs as you, so an agent could run `atelier` in it with the key of your command line. If that key belongs to an admin and may do more than the role, Atelier refuses each command of the shell, also in scripts. The settings of the role say which key it is and what it may do more. You have three choices:

- Turn the shell off for this role.
- Let the role do the same as the key.
- Make a key for the command line that may do less.

This prevents that an agent gets around its role by accident. It does not isolate a shell that is allowed.

An instance never gets a key. The controller has one, and gets a separate token for each role, which ends after 15 minutes and works only in its own initiative.

## Skills, MCP servers, and trust

Agents get the instructions of the project, such as its `AGENTS.md`, and the skills and MCP servers from your setup of Pi: `~/.agents/skills/`, `~/.pi/agent/skills/`, and `~/.pi/agent/mcp.json`. They do not load your other settings or logins of Pi, and only those of your [extensions](#extensions-of-pi) that you turn on.

A project can bring its own in `.agents/skills/`, `.pi/skills/`, and `.pi/mcp.json`. They can run programs, so Atelier asks once whether you trust the project, under **Agents** in the browser. Until you answer, agents work without them. The controller says in its terminal that it waits for the answer, but takes none there, because an agent could type it.

Your answer is saved outside the project, in the configuration folder of Atelier in your account. It belongs to this workspace. If you delete the project and put another one in the same folder, Atelier asks again. It does not ask again when the files of the project change.

MCP servers from your own setup start in the folder of the project, as in Pi, so a server that runs with `bun` or `npx` reads the configuration of the project.

You sign in to MCP servers under **Agents > Connections**, once for all agents of the initiative. The page also shows which servers work and which tools they have. The logins are kept in the password store of your system. An instance gets the current token of a server and never what renews it. Atelier registers itself with each service as "Atelier". If a service does not allow that, set `oauth.clientId` for the server in `mcp.json`.

`atelier role set-tools` and the settings turn skills, servers, and single tools off for a role. A server without a choice of tools offers all of them, including ones that it adds later.

## Extensions of Pi

The settings of each role list the extensions in your setup of Pi, under **Agents > Settings**. They are in `~/.pi/agent/extensions/`, or in `extensions/` of the folder that `PI_CODING_AGENT_DIR` names. This variable only counts if you start the controller in a terminal. Otherwise an agent that starts it could choose the folder. **All are off**, also new ones that appear later.

> **An extension can run any code with your rights.** Turn on only what you trust.

What you turn on applies to one role, only for you and on this machine. It is not shared through Git, so a change that you pull turns nothing on. Everybody who may change pages and records in your server can turn on an extension that is in your folder. `atelier role tools` and `atelier role set-tools` show and change the same, with names such as `extension:rtk.ts`. A `*` turns an extension on only in a name that starts with `extension:`.

| Question             | Answer                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| What is listed       | Files that end in `.ts` or `.js`, and folders with an `index.ts`, an `index.js`, or a `package.json` with `pi.extensions` |
| When the list is new | When the controller connects, when an instance starts, and when you reload agents                                         |
| What never runs      | Extensions that are off, and those in `.pi/extensions/` of the project, because somebody else can have written them       |
| When a change counts | The instances of the role restart, which empties their context. One that works does it after its task                     |
| One that fails       | The agent works without it, and the settings show why                                                                     |

The rules of Atelier still apply to the tools and commands of Pi:

- The file tools do not open `.env` files or the logins of Atelier, and change nothing in the workspace folder, also if an extension changes a path. On Windows, they also open no network paths outside of the project.
- Commands and keys that are off in a console stay off.
- [Large outputs](#large-outputs) are shortened after the extensions are done with them.

Atelier cannot check a tool that an extension adds itself, or what the code of an extension does on its own.

### Example: RTK

[RTK](https://github.com/rtk-ai/rtk) shortens the output of common commands. Atelier does not include it. To use it with your implementer:

1. Install RTK, as its documentation describes.
2. Run `rtk init --agent pi --global`, which writes `~/.pi/agent/extensions/rtk.ts`.
3. Turn `rtk.ts` on under **Agents > Settings** for the implementer, or run `atelier role set-tools hyperagentic.implementer --enable extension:rtk.ts`. If the command does not know the name, start the controller first.

A `git status` of the implementer then runs as `rtk git status`. Atelier leaves a short output as it is, and a line such as `[full output: rtk recall ...]` stays in one that is still too large.

## What the tools of Atelier answer

The tools that read the workspace answer with short text: one line for each page, record, or place that a search finds. A list with more than 350 lines or 10 KB shows the first ones, says how many there are, and says how to ask for the rest or for a part. A page or record that the agent reads is always complete, with its revision, and says if it is drifted. An operation says what it saved, or why nothing changed.

A script of the agent gets the same as data, without the limit for lists. Only the number of places that a search returns still applies.

## Access to models

You enter a key and its address under **Agents > Connections**. The controller keeps them in the password store of your system, separately for each initiative, and for each role that has its own key. A key is only sent to the address that you entered it for, so you have to enter it again if you change the address.

On a machine without a password store, set `ATELIER_MODEL_KEY` before you start the controller. If there is a password store and it is only locked, Atelier says so and does not use the variable. It contains the key, or an address and a key with a space between them. It applies to the initiative that you start the controller for. What you enter in the browser is then forgotten when the controller stops.

Atelier does not use other keys that are set in your terminal, such as `OPENROUTER_API_KEY`, or logins from Pi. An extension can [supply the key](../how-to/extend-atelier.md#keys-for-models-serverts) instead. If its code changes, the roles that use it wait until you [allow it again](../how-to/extend-atelier.md#allow-an-extension).

## Costs and limits

Atelier records the tokens and the cost of every request to a model, and shows them for each role, each task, and the initiative under **Costs**. These numbers stay on your machine, in `.local/agents/usage/`. If the service does not say what a request cost, the cost comes from its price list, so it can differ from your invoice. Without a price, the cost is unknown.

Each role has a limit for what one task may cost. The agent stops there and asks you, and it continues when you allow more in its console or in the settings. You can also set a limit for each day under **Costs**, which is off until you enter an amount. When it is reached, running tasks finish, and no new task starts until you allow more or the next day begins on the clock of your machine. This includes messages in a console. Atelier checks limits between requests, so one large request can go over a limit, and unknown costs do not count.

## Consoles

You can type to an agent in its console in the browser. What you type while it works changes its current tasks, and with Alt+Enter it waits until they are done. If the agent has nothing to do, your message is a new task that knows what was said before, until you type `/clear` or the agent gets another task. Esc stops it.

If an agent needs something from you, it asks a question. You can answer in its console or on the page with the open questions, and the agent then continues. Until then, it keeps the project files and the page that it is changing, and other tasks that need them say what they wait for. Pages that it cannot finish yet show the question. If the instance ends in the meantime, both become free, and another instance continues once you answer.

## Replies to a comment

When no available agent has the role a task needs, the notice on the activity bar, the comment, or the plan step tells you which role is missing. Use **Choose another agent** to give the existing task to someone else, or use **Open Agents** to connect an agent, change its roles, or start the controller. An agent that becomes available for the missing role can take the same task as soon as it listens. If nobody is listening, the activity bar also links to **Agents**.

With **Auto**, a reply goes to the role or agent that handled the thread last. If one of its instances still has the thread in its context, it continues there and learns which pages and records changed since then. An instance keeps its context for the idle time in the settings of its role, unless another task needs the instance. Otherwise the task starts with an empty context and gets the earlier comments with their results. Changing the model or the instructions of a role also empties the context.

Comments about the same page that you send together go to one instance, and each gets its own result.

## The researcher

Agents can send the researcher with a question, for example which tests fail. The researcher runs the commands in its own context with its own model, so only a short answer reaches the agent that asked. Its cost counts toward the task of that agent. A sent researcher starts even if the maximum is reached. If it cannot work, the agent learns why and goes on without it. When you stop the agent, its researcher stops as well. A sent researcher leaves the project files to the agent that sent it.

## Large outputs

An output with more than 350 lines or 10 KB is shortened before the agent gets it. This applies to commands, to what a script prints, to reading a file, and to searches. The agent gets the first and last 50 lines with their numbers, and the exit code of a command. Each of the two parts is also at most a quarter of the limit for KB, so that a few long lines get shorter as well. A line that says how another tool gives its full text, such as `[full output: rtk recall ...]`, stays.

The settings of each role change these numbers, under **Agents > Settings**, for everyone in the initiative. An empty field means the default:

| Setting                | Default | Values                                                                              |
| ---------------------- | ------- | ----------------------------------------------------------------------------------- |
| Line limit for outputs | 350     | Up to 2,000. 0 turns this limit off                                                 |
| KB limit for outputs   | 10      | Up to 50. 0 turns this limit off, and each part is then at most 12.5 KB             |
| First and last lines   | 50      | 1 to 1,000. If the first and last lines are all of an output, the agent gets it all |

Pi cuts an output at 2,000 lines or 50 KB before Atelier sees it, so no setting gives an agent more than that. With both limits off, the agent gets outputs as Pi gives them.

A shortened output starts by saying how long it is, and ends with a note like this one, before the exit code of a command:

```text
[Left out: 2,900 lines and 13 KB.
The full text is in /home/you/project/.atelier/.local/agents/outputs/.../output.log.
- If you know what you are looking for, search in this file, or read certain lines of it with offset and limit.
- If you have a question about it, send the researcher with the question and this path.
Do not run the command again to see the rest.]
```

The note only names the researcher if it can work, and only names a file if there is one.

| Where the output is from | Full text                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A file                   | The file itself. Nothing is copied                                                                                                                           |
| A command or a script    | A file in `.local/agents/outputs/` that only your user can read. If Pi saved it already, Atelier moves that file                                             |
| A search                 | What the search returned, in the same folder. If Pi stopped the search at its own limit, there is nothing more to save, and the note says to search for less |

If the file cannot be saved, the note says so. If a command was stopped and Pi only says in text that it cut the output, Atelier does not use the path in that text.

These are never shortened:

- what the researcher gets, because it is sent to read all of it
- the files of skills, which are instructions
- a file of which the agent asked for certain lines
- what a script gets from the tools that it calls
- pictures, the tools of Atelier, and the tools of MCP servers

A saved file is deleted when its task is finished, failed, or withdrawn. It stays while the task waits for you. If an agent works on several tasks together, an output belongs to all of them that are still open, and is deleted when the last one ends. An output without a task is deleted when its agent ends. The server deletes the files, so what ended while it did not run is deleted when it starts.

## Files, pages, and commits

One task at a time changes the files of the project. If such a task ends early, nothing is reverted. The next agent that edits files learns which ones were changed. If two tasks are about the same page or record, the second one waits until the first is finished, and then starts with what the first one changed and why. If your tasks contradict each other, agents are told to ask you which one counts.

Agents commit only if the project or you tell them to. They are told to add only the files of their task, by name, and only one agent commits at a time. A `git add` or `git commit` that you run yourself is not coordinated with them.

The file tools of agents refuse to open `.env` files, except templates such as `.env.example`, and the instructions tell agents not to read them. An agent with a shell can still do it.

The file tools also keep out of the folder with the logins of Atelier, and change no file in the workspace folder except in `extensions/`. Agents change pages and records with the tools of Atelier, which check each change.

## Work of the embedded Playbook

**Decisions.** An agent can accept a decision if you tell it to, and the decision then shows your message. If a decision changes while an agent applies it, Atelier refuses the next save of that agent and closes the task. Some pages can then keep the earlier version:

- **Accept** sends the editor a task to correct only these pages. It sends nothing if there are none.
- **Accept and apply** sends one task for all pages that the decision affects, which also names these.
- An agent that saves a decision for you [requests the task itself](cli.md#decisions).

The card of the decision under **Decisions** names these pages next to **Accept**, such as "One page already has the earlier version". If the decision is accepted, no task is on the way, and a page still has the earlier version, the card says that too, and **Correct this page** or **Correct these pages** sends the task.

**Plans.** Each step is a task of its own and gets the results of the steps that it depends on. A `hyperagentic.reviewer` step always starts with an empty context, even if the same instance did a step before it or was reassigned. Within the same plan execution, a non-review step can reuse an idle warm instance if it is compatible (same `contextGroup` or depends directly on the instance's previous step), its context is still economical (within **Max context tokens**, or the model's window, and within **Idle minutes**), and its settings and Git baseline are still valid (with changed files and artifacts reported on continuation). Otherwise it starts with an empty context. An agent checks the acceptance criteria of a step before it finishes the step, and reports each result. A step with a failed check cannot be finished as done, and a criterion that nobody reported is shown as not run. Before an agent runs checks, it takes the project files, so that nobody changes them in the meantime.

**Reviews.** If a review finds a problem in an earlier step, the review fails, and the steps after it do not start. The findings go to the agent that had that step, also if it is an external one. Afterwards the review runs again, and the rest of the plan follows once it passes.

You set how many of these rounds are allowed when you execute the plan. The limit applies to each review step. A review that you try again in the same execution keeps its limit and its rounds, and a new execution starts to count again. The plan stops, and you decide with the buttons on the plan page, in these cases:

- The rounds are used up. A round that you start with the button counts as well.
- The review names no step to correct.
- A step to correct cannot start: it is on hold, an agent already has it, or it needs another step that is not done.

The findings of two reviews are not collected. If both look at the same step and run at the same time, the second findings can wait for you. `atelier validate` warns about each such pair, unless one review depends on the other, directly or through other steps:

| Question                     | Rule                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------- |
| Which steps a review reaches | Those that it depends on, also through other steps, up to an earlier review            |
| Which of them it looks at    | If it has `carriesOut`, those that carry out one of these pages. Otherwise all of them |
| What does not count          | Finished, archived, and on-hold steps, both as reviews and as steps that they look at  |

A review of several problems names all of them in its `carriesOut`.

**Build report.** When agents share the steps of a plan, Atelier sends one more task to the editor once no step is unfinished. The editor has the checks of the plan run and submits the report, which also says what is left. A single step that you run creates no report. If you try a step again, it still belongs to its execution, so a new report follows. If your own agent does the whole plan, it submits the report itself.

**Self-Dev.** A comment about Atelier itself goes to the implementer, which changes its source. If the server does not come back after such a change, the controller lists the changed files in its terminal, so that you can repair them. The controller and its instances keep the code that they started with, and the browser tells you when to restart them.

## What stays on your machine

What the agents did is saved in `.local/agents/runs/`, and Git ignores it. The UI shows it for the last 200 tasks of an initiative. It contains the output of commands, so it can also contain what those printed. Atelier only removes the key for the models from it. A large output is there in its short form. The same is true for the full texts in `.local/agents/outputs/` while their tasks are open.

## If you start Atelier from its source

Bun loads the `.env` files and the `bunfig.toml` of the folder where it starts, and a `bunfig.toml` can run code. The standalone program loads neither. The command from npm ignores the `.env` files, but [loads the `bunfig.toml`](cli.md#projects-that-you-do-not-trust). The instances that a controller starts load neither.

If you start `src/bin.ts` with `bun` yourself, add both options. The controller refuses to start without the first one. On Windows, write `--config=NUL` in PowerShell and in the Command Prompt:

```sh
bun --no-env-file --config=/dev/null src/bin.ts controller --initiative <id>
```

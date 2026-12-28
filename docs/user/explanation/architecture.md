# How Atelier works

You and your agents work on the same pages and records, you in the browser and they with the CLI. The code in your repository stays the source of truth. Atelier is where you plan, decide, and read what came of it.

This page explains how that works inside. The [glossary](../reference/glossary.md) explains the words.

## The three parts

| Part              | Where its code is                                      | What it does                                                                                                                   |
| ----------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Core              | Everything in `src/` except `src/playbooks/`           | Works with any Playbook. It saves the workspace, shows it in the browser, delivers signals, and runs agents                    |
| Embedded Playbook | `src/playbooks/hyperagentic/`                          | A way of working for software: four phases with their pages, records, rules, operations, and roles. Its id is `hyperagentic`   |
| Extensions        | `.atelier/extensions/<folder>/`, or a package of yours | Add something for one project or for a company, such as another Playbook, a view, an operation, or a source of keys for models |

Core contains nothing that belongs to one Playbook. The embedded Playbook uses only what every extension can use as well: the public interface in `src/client.ts`, `src/index.ts`, and `src/model/`. Two tests in `src/atelier.test.ts` check this. One searches Core for names of the embedded Playbook, and the other one searches the Playbooks for imports from the inside of Core and for access to files. Only `src/bin.ts`, the program that you start, puts the two together.

A Playbook or an extension never gets the path of a file in the workspace. It reads and changes pages and records through `AtelierService`, so all rules below also apply to it. It is still a program that runs with your rights.

## Core

### What a workspace contains

Pages are Markdown files, and records are JSON files. Each one has a file of its own, so two branches rarely change the same file. Everything outside of `.local/` belongs in Git.

```text
.atelier/
├── workspace.json                 # version of the stored data
├── initiatives/<id>/
│   ├── initiative.json            # its title, goal, and Playbook
│   ├── pages/<slug>.md
│   ├── records/<collection>/<id>.json
│   ├── comments/<id>.json
│   ├── iterations/<id>.json
│   ├── impact/                    # what you entered for Atelier Impact
│   └── roles/<role>.json          # settings of built-in agents
├── extensions/<folder>/
└── .local/                        # only on this machine, and ignored by Git
    ├── state.json                 # which initiative is open
    ├── versions.json              # versions of the data in this folder
    ├── signals.json               # signals with their tasks
    ├── inbox.json                 # messages from agents to you
    ├── write.lock
    ├── agents/                    # your own settings, costs, and what agents did
    └── initiatives/<local name>/dependencies.json
```

`<id>` is a name that people can read, such as `payment-api`. It is made from the title when the initiative is created, and a new title does not change it.

Data in `.local/` is stored under a local name. This is the id with the time when the initiative was created, such as `payment-api-20261219T185606388Z`. The time comes from `createdAt` in `initiative.json`. The local name prevents that an initiative gets the data of another one:

- If you delete `payment-api` and create it again, the new one does not get the costs, signals, and keys of the old one.
- Two branches can each have their own `payment-api`. Each of them keeps its own local data.
- If somebody changes the id in Git by renaming the folder, the time stays the same, so Atelier finds the local data and renames it.
- If you copy the folder of an initiative, both have the same time. Atelier then only uses the one that it knows, and says what to do with the copy: delete it, or give it another `createdAt`.

The local data of an initiative that is only on another branch stays until you delete the initiative in Atelier.

### Signals and tasks

A signal is what you send when you want something from an agent. It contains one or more tasks.

```mermaid
sequenceDiagram
  accTitle: From a comment to its result
  accDescr: An external agent listens for signals. You send a comment, the web app saves it as a signal, and the listener claims it and prints it. The agent changes a page, the browser shows the change, and the agent finishes the task and listens again.
  participant You as You (browser)
  participant App as Web app
  participant Store as Workspace
  participant Agent as External agent (CLI)

  Agent->>Store: atelier listen (waits)
  You->>App: Send a comment
  App->>Store: Save a signal in .local/signals.json
  Store-->>Agent: Claim the signal, and print it as JSON
  Agent->>Store: atelier page patch
  Store-->>App: A file changed
  App-->>You: Show the new text
  Agent->>Store: atelier finish --as done
  App-->>You: Show the result at the comment
  Agent->>Store: atelier listen (waits again)
```

Each task has its own status and result. An agent can finish three of four comments and report that the last one failed, and only that comment stays open. A task says what you asked for, which agent you chose for it (`chosenAgent`), and which agent has or had it (`agent`). The status of the signal is not saved, because it follows from its tasks: ready, claimed, waiting, or done.

An agent claims a task before it works on it, so that nobody else does the same work. If the agent stops without finishing, the claim ends after 30 minutes and the task is offered again. You can also choose **Send again** earlier. **Cancel** withdraws a signal that no agent has claimed yet. Its comments stay open, and you can send them later.

A task can wait for a record, such as a question that only you can answer. The agent then gives its claim back. Once you answer, Atelier sends one signal for everything that waited for this answer.

A task can have a list of checks. The agent reports the result of each, and a task with a failed check cannot be done.

### Drift

A page or a record can depend on others. If the text of one of them changes, everything that directly depends on it is drifted: somebody has to check whether it still fits. What is further away is not marked. If the change matters there too, then the page in between changes as well, and that marks the next one.

What a page depends on follows from what it says:

- **It names a page of the phase before it** in `dependsOn`. Then it depends on what it names, on its parent page, and on the records that its text links to, such as decisions. A link in its text to another page does not count, because mentioning a page does not mean building on it.
- **It names none.** Then it depends on all top pages of the phase before it, and on every page of its own or an earlier phase that its text links to.

For example, two problems each have a discussion that names its problem. If you change the first problem, only its own discussion is drifted. A summary of all discussions that names no problem is drifted too.

The embedded Playbook has two more rules that work in the same way. A source marks the pages that name it, or all top pages in Discover if no page does. A one-way door marks the models of the problems that it names in `problems`, or all models if it names none, and always the plan.

A page that nobody has written yet, because it is empty or still has the text of its template, is never drifted. Closing an iteration marks nothing as drifted either. What was drifted because of something that stays is still drifted afterwards.

To notice changes, Atelier saves a hash of the content of everything that a page or record depends on, at the time when it was last checked. These are in `dependencies.json`, on your machine.

Saving a drifted page does not clear the mark, because the new text can be about something else. Somebody has to reconcile it, which confirms that it was checked. The state of a page follows from drift and from the rules of the Playbook: open, aligned, or settled.

### Changes at the same time

The web app, the controller, and each command are separate processes. Two things keep them from overwriting each other:

- Every change takes a lock, `.local/write.lock`, so that one change finishes before the next one reads. The operating system releases it if a process crashes. A file is replaced in one step, so nobody reads half of it.
- Pages and records have a revision, which is made from their content. An agent sends the revision that it read when it saves (`--if-revision`), and the browser always does. If somebody else saved in between, Atelier refuses the change. A command without `--if-revision` replaces what is there.

### Operations

An operation is a complete piece of work that an agent does with one call. Core has `apply-change-set`, which saves edits to several pages and records together. Playbooks and extensions add their own in the same way.

An operation can read the current state, apply a change set, and reconcile artifacts with what they depend on. It holds the lock from start to end, and checks a change set completely before it writes the first file. The files are still replaced one after the other, so a crash at that moment can leave only a part of them saved.

### Iterations

When you close an iteration, Atelier moves settled pages into it, together with the ids of the decisions that belong to them. You choose the pages, because a page can be settled and still describe work that is open. Atelier suggests all settled pages. The other pages and all records stay where they are. Links to a page that moved open it in its iteration.

With the embedded Playbook, an iteration that contains the page of the plan also lists its finished steps. They stay in the plan record as archived steps, and the next iteration does not list them again. The archive policy of the Playbook has the rules, for example which types of pages always stay.

### Upgrades

Core and each Playbook have a version for the data that they store. It only changes when existing data has to change, so most releases need no upgrade. Atelier contains no code that converts old data. Your coding agent does it with written instructions.

| What                                | Where its version is                                      |
| ----------------------------------- | --------------------------------------------------------- |
| Data of Core in Git                 | `coreDataVersion` in `.atelier/workspace.json`            |
| Data of a Playbook in an initiative | `playbookDataVersion` in its `initiative.json`            |
| Data on this machine                | `.atelier/.local/versions.json`, also for each initiative |

Everything that opens a workspace compares these versions first: the web app, the listener, and all other commands. If the data is newer than the program, Atelier asks you to update it. If the data is older, Atelier stops, changes nothing, and prints a text for your coding agent. [Upgrade a workspace](../how-to/upgrade-a-workspace.md) says what to do then.

The text has the instructions of Core and of the Playbooks for all versions in between, so you can skip releases. The data in Git and on your machine are compared separately. If a colleague upgraded the workspace and you pull it, your text only covers the data on your machine. The local data of an initiative that is only on another branch waits until you switch to that branch.

A program that runs already compares the versions again before each write, because you can switch to a branch that is not upgraded. The web app then shows the text, and the listener and the controller end with it.

### Built-in agents

The controller is a process of its own that runs the agents of one initiative. It connects to the web app and asks it for tasks, so it does not open the workspace itself. Each instance of a role is one more process, which runs [Pi](https://github.com/earendil-works/pi). Only `src/infrastructure/agents/pi/` knows Pi. The rest of Core knows roles, tasks, and results. The Playbook defines most of the roles, and which tasks they get.

The controller renews the claims of its instances. If it cannot reach the web app, it pauses them before a claim ends, so that nobody else works on the same task at that moment.

Two things can only be used by one task at a time: the files of the project, and each page or record. A task that needs one of them waits until it is free, and starts with what changed in the meantime.

[How built-in agents behave](../reference/built-in-agents.md) has the details.

### External agents

An external agent is one that you run yourself, such as Claude Code. While its listener waits, it renews an entry in `.local/agents/external.json` about every 10 seconds. The entry has the name and the roles of the agent and is valid for 30 seconds. This is how the browser knows who is there. The listener ends with each signal, and from then on the claim says that the agent is working.

A task that you gave to an agent waits for that agent. For all others, a role that runs in Atelier comes first. If it does not run, an external agent gets the task if it takes the role that the plan step names, or the one that would do this work with **Auto**.

External agents follow the same rules about project files, pages, and records as built-in ones. An agent that listed only roles that do not edit project files does not have to wait for them. Several listeners with the same name are one agent, so Atelier does not keep them from changing the same files.

## The embedded Playbook

It is called Hyperagentic Software. Core knows it only through the same interface as every other Playbook.

| Part           | What it defines                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phases         | Discover, Discuss, Model, and Plan                                                                                                                |
| Records        | Decisions, questions, grillings, glossary terms, diagrams, sources, a plan, and a build report                                                    |
| Page types     | For example a problem brief, a decision log, a domain model, architecture boundaries, and a plan. `atelier hyperagentic template list` lists them |
| Rules          | When a page is aligned or settled, what an iteration keeps, and what `atelier validate` finds, such as an accepted decision without a page        |
| Operations     | Apply an accepted decision to pages, and grill a page in rounds                                                                                   |
| Roles          | Architect, researcher, editor, engineer, implementer, and reviewer. The assistant is from Core                                                    |
| Parts of pages | Lists and diagrams that a page can show with a placeholder, such as `[[hyperagentic:diagram:login]]`                                              |

### Approvals

Only you accept a decision. The Playbook checks this each time a decision is saved, no matter whether an agent, an operation, or the browser does it. The approval links to a comment, an answered question, a message in the console of an agent, or a quote, and keeps a copy of the words.

A decision that no longer applies gets the status `replaced`. It names the decisions that apply instead, or says why it no longer applies. This needs an approval as well. The browser hides replaced decisions until you select their filter, and links to them still open them. `atelier validate` warns about pages and accepted decisions that depend on one.

This prevents mistakes and does not stop an agent that wants to get around it. An agent with a shell runs as the same user as you, so it could write the files directly.

### Plans

Each open step of a plan becomes a task when you execute the plan, and the result of the task is saved in the step. If built-in agents did any of the steps, Atelier sends one more task at the end, which runs the checks of the plan and submits the build report.

### Grilling in rounds

Core delivers the tasks of a grilling like all others. The Playbook decides what comes next: another round, your answers, a check by an agent that has not seen the page, or the end. It keeps this in the collection `grillings`.

## Extensions

An extension has one id, which is used for its command, its routes, its placeholders, and the tools of agents. It can bring a Playbook of its own, add something to another one, or work with every Playbook. Core creates its command and its routes from what it registers:

| What                 | Address                                          |
| -------------------- | ------------------------------------------------ |
| Command              | `atelier <id>`                                   |
| Routes of a Playbook | `/api/initiatives/<initiative>/playbooks/<id>/`  |
| Routes of others     | `/api/initiatives/<initiative>/extensions/<id>/` |
| Placeholders         | `[[<id>:<kind>:<name>]]`                         |

[Extend Atelier](../how-to/extend-atelier.md) shows how to write one.

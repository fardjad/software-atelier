# How Atelier works

You and your agents work on the same pages and records, you in the browser and they with the CLI. The code in your repository stays the source of truth. Atelier is where you plan, decide, and read what came of it.

This page explains how that works inside. The [glossary](../reference/glossary.md) explains the words.

## The three parts

| Part              | Where its code is                                      | What it does                                                                                                                   |
| ----------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Core              | Everything in `src/` except `src/playbooks/`           | Works with any Playbook. It saves the workspace, shows it in the browser, delivers signals, and runs agents                    |
| Embedded Playbook | `src/playbooks/hyperagentic/`                          | A way of working for software: four phases with their pages, records, rules, operations, and roles. Its id is `hyperagentic`   |
| Extensions        | `.atelier/extensions/<folder>/`, or a package of yours | Add something for one project or for a company, such as another Playbook, a view, an operation, or a source of keys for models |

Core contains nothing that belongs to one Playbook. The embedded Playbook uses the same public interfaces as any extension, including the types in `software-atelier/application`. Only `src/bin.ts`, the program that you start, puts Core and the embedded Playbook together.

A Playbook or an extension never gets the path of a workspace file from Core. Its routes get an `Atelier` limited to the initiative in the address. It reads and saves records and runs operations through Core, so the same workspace rules apply. Extension code still runs with your rights.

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
│   └── roles/<role>.json          # settings of built-in agents
├── extensions/<folder>/
└── .local/                        # only on this machine, and ignored by Git
    ├── state.json                 # which initiative is open
    ├── versions.json              # versions of the data in this folder
    ├── signals.json               # signals with their tasks
    ├── inbox.json                 # messages from agents to you
    ├── activity.jsonl             # who changed what, one line for each change
    ├── write.lock
    ├── recovery.json              # whether this machine has turned on recovery
    ├── generation                 # changes when a multi-file save finishes or is set aside
    ├── unfinished-change.json     # the prepared save, present while recovery may be needed
    ├── unfinished/                # prepared saves set aside for manual repair
    ├── handoff.json               # pauses new claims during recovery activation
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
  accDescr: An external agent listens for signals. You send a comment, the server saves it as a signal, and the listener claims it and prints it. The agent changes a page, the browser shows the change, and the agent finishes the task and listens again.
  participant You as You (browser)
  participant App as Server
  participant Store as Workspace
  participant Agent as External agent (CLI)

  Agent->>App: atelier listen (waits)
  You->>App: Send a comment
  App->>Store: Save a signal in .local/signals.json
  App-->>Agent: Claim the signal, and print it as JSON
  Agent->>App: atelier page patch
  App->>Store: Save the page
  App-->>You: Show the new text
  Agent->>App: atelier finish --as done
  App-->>You: Show the result at the comment
  Agent->>App: atelier listen (waits again)
```

Each task has its own status and result. An agent can finish three of four comments and report that the last one failed, and only that comment stays open. A task says what you asked for, which agent you chose for it (`chosenAgent`), and which agent has or had it (`agent`). The status of the signal is not saved, because it follows from its tasks: ready, claimed, waiting, or done.

An agent claims a task before it works on it, so that nobody else does the same work. If the agent stops without finishing, the claim ends after 30 minutes and the task is offered again. You can also choose **Send again** earlier. **Cancel** withdraws a signal that no agent has claimed yet. Its comments stay open, and you can send them later.

A task can wait for a record, such as a question that only you can answer. The agent then gives its claim back. Once you answer, Atelier sends one signal for everything that waited for this answer.

A Playbook can ask for more in a result than whether the task is done. For example, a step of a plan in the embedded Playbook can list checks. The agent reports the result of each, and a task with a failed check cannot be done.

### Drift

A page or a record can depend on others. If the text of one of them changes, everything that directly depends on it is drifted: somebody has to check whether it still fits. What is further away is not marked. If the change matters there too, then the page in between changes as well, and that marks the next one.

What a page depends on follows from what it says:

- **It names a page of the phase before it** in `dependsOn`. Then it depends on what it names, on its parent page, and on the records that its text links to, such as decisions. A link in its text to another page does not count, because mentioning a page does not mean building on it.
- **It names none.** Then it depends on all top pages of the phase before it, and on every page of its own or an earlier phase that its text links to.

For example, two problems each have a discussion that names its problem. If you change the first problem, only its own discussion is drifted. A summary of all discussions that names no problem is drifted too.

The embedded Playbook has two more rules that work in the same way. A source marks the pages that name it, or all top pages in Discover if no page does. A one-way door marks the models of the problems that it names in `problems`, or all models if it names none, and always the plan.

A page that nobody has written yet, because it is empty or still has the text of its template, is never drifted. Archiving marks nothing as drifted either. What was drifted because of something that stays is still drifted afterwards.

To notice changes, Atelier saves a hash of the content of everything that a page or record depends on, at the time when it was last checked. These are in `dependencies.json`, on your machine.

Saving a drifted page does not clear the mark, because the new text can be about something else. Somebody has to reconcile it, which confirms that it was checked. The state of a page follows from drift and from the rules of the Playbook: open, aligned, or settled.

### Changes at the same time

The server, the controller, and the listeners are separate processes. Commands are clients of the server: a command sends what you typed, and the server reads and saves the files with what it has loaded. So there is one set of rules, the one of the running server, and a command stops if that is older than itself or than the extensions on disk. A change from a command still counts as one from a command. Only what you do in the browser counts as your own confirmation, so an agent cannot accept a decision or answer a question as you. A listener and `atelier export` are clients of the server too.

Two things keep the processes from overwriting each other:

- Every change takes a lock, `.local/write.lock`. The operating system releases it when the process exits.
- Pages and records have a revision, which is made from their content. An agent sends the revision that it read when it saves (`--if-revision`), and the browser always does. If somebody else saved in between, Atelier refuses the change. A command without `--if-revision` replaces what is there.

With recovery active, Atelier collects the files for a change before replacing any of them. A multi-file save prepares all the replacements and deletions in `.local/unfinished-change.json`. After the replacements reach disk, Atelier updates the generation and removes the prepared file. Readers that need several files check the generation and prepared file before and after the read. If a save overlaps the read, Atelier waits or retries.

An error before preparation finishes leaves the workspace files as they were. An I/O error during replacement leaves the prepared file available. Once the cause is fixed, the server finishes the save: with the next command while it runs, or when it starts. The same recovery runs after a crash. If someone changed a file in the meantime, for example by switching branches, Atelier leaves the remaining files alone and sets the prepared change aside. [Validation explains what to check](../reference/cli.md#crash-recovery).

Older processes write without checking for a prepared change. [Turn on crash recovery](../how-to/upgrade-a-workspace.md#turn-on-crash-recovery) from outside the controller so running work can finish and the old processes can stop before the new write path starts.

### What the browser does with a change

An open tab shows a change a moment after it was saved, whoever saved it. The page does not load again, and what you read or type stays where it is:

- **Only the difference arrives.** The server tells each tab that something changed. The tab asks for the new state and says which one it has, and gets only what is different.
- **Only the difference is drawn.** A changed paragraph, row, or badge is replaced in its place, and lights up for a moment. A diagram that did not change is not drawn again.
- **New code takes over in place.** New styles replace the old ones, and a changed extension is drawn again without the rest. A new version of the UI prepares itself in the background, waits until you stop typing and close a dialog, and then takes the place of the old one. Your scroll position and your drafts stay.

The page loads again only when you sign in or out, because nothing that the person before could see may stay on the screen, or if new code cannot take over.

A link to a heading or a record leads exactly there, and stays there if a diagram above it is drawn later. Every heading has such a link, which appears when you point at it. It is made from the words of the heading, as on GitHub, so it breaks if somebody renames the heading, but not if somebody adds another one above.

### Operations

An operation is a complete piece of work that an agent does with one call. Core has `apply-change-set`, which saves edits to several pages and records together. Playbooks and extensions add their own in the same way.

An operation can read the current state, apply a change set, and reconcile artifacts with what they depend on. It holds the lock from start to end. With recovery active, reads inside the operation see its collected edits, and Atelier commits the whole operation when it returns. The same recovery rules apply if the process stops during replacement.

### Iterations

When you archive pages, Atelier moves them into a new iteration, together with the ids of the decisions that belong to them. You choose which ones, and Atelier suggests everything that is settled. The other pages stay where they are, and so do decisions and other records. In the Hyperagentic Playbook, the measures, the records of the chains, and the grillings of the pages that moved leave their collections, and the iteration keeps them. Links to a page that moved open it in its iteration. Pages that stay lose their links to the pages that moved, so that a new page with an old slug does not get them.

A Playbook can put pages into groups that belong together, such as the [chains](#the-chain-of-a-problem) of the embedded Playbook. Then:

- A group goes into the iteration as a whole or not at all.
- A page that a group outside of the iteration needs too stays in its phase. The iteration gets a copy of it, as it is at that moment. If the page is archived later, it is in both iterations, and a link opens the newest one.
- You can archive a group or a page that is not settled if you say why. The iteration keeps what was missing, your reason, and where you decided it. A page that nothing needs, as the Playbook says, goes without a reason.

An iteration also keeps what Atelier takes apart: the links of other pages to the ones that moved, and what each of them was compared with for drift.

You can unarchive a group, a page, or a whole iteration. Everything is then as it was: the pages, their links in both directions, and their drift. Nothing that stayed gets drifted because of it. A page that several groups share has its newest text, wherever that is, and the iterations of the other groups keep a copy. An iteration that has nothing left is deleted.

The archive policy of the Playbook has more rules, for example which types of pages always stay.

### Upgrades

Core and each Playbook have a version for the data that they store. It only changes when existing data has to change, so most releases need no upgrade. Atelier contains no code that converts old data. Your coding agent does it with written instructions.

| What                                | Where its version is                                      |
| ----------------------------------- | --------------------------------------------------------- |
| Data of Core in Git                 | `coreDataVersion` in `.atelier/workspace.json`            |
| Data of a Playbook in an initiative | `playbookDataVersion` in its `initiative.json`            |
| Data on this machine                | `.atelier/.local/versions.json`, also for each initiative |

Everything that opens a workspace compares these versions first: the server, and a command that works on the files or finds no server. If the data is newer than the program, Atelier asks you to update it. If the data is older, Atelier stops, changes nothing, and prints a text for your coding agent. [Upgrade a workspace](../how-to/upgrade-a-workspace.md) says what to do then.

The text has the instructions of Core and of the Playbooks for all versions in between, so you can skip releases. The data in Git and on your machine are compared separately. If a colleague upgraded the workspace and you pull it, your text only covers the data on your machine. The local data of an initiative that is only on another branch waits until you switch to that branch.

A program that runs already compares the versions again before each write, because you can switch to a branch that is not upgraded. The UI then shows the text, and the listener and the controller end with it.

### Built-in agents

The controller is a process of its own that runs the agents of one initiative. It connects to the server and asks it for tasks, so it does not open the workspace itself. Each instance of a role is one more process, which runs [Pi](https://github.com/earendil-works/pi). Only `src/infrastructure/controller/instance/` runs Pi. The rest of Core knows roles, tasks, and results. The Playbook defines most of the roles, and which tasks they get.

The server also checks what each role may do. The controller has a key that by itself can do almost nothing. For each call of an agent, it adds a short token of the role, which it gets from the server. The token names the role, the initiative, and the key of the controller, so the server can compare the call with the current permissions of the role. The process of an agent gets neither, because an agent with a shell could read them there.

The controller renews the claims of its instances. If it cannot reach the server, it pauses them before a claim ends, so that nobody else works on the same task at that moment.

Two things can only be used by one task at a time: the files of the project, and each page or record. A task that needs one of them waits until it is free, and starts with what changed in the meantime.

[How built-in agents behave](../reference/built-in-agents.md) has the details.

### External agents

An external agent is one that you run yourself, such as Claude Code. While its listener waits, the server renews an entry for it in `.local/agents/external.json` about every 10 seconds. The entry has the name and the roles of the agent and is valid for 30 seconds. This is how the browser knows who is there. The listener ends with each signal, and from then on the claim says that the agent is working.

A task that you gave to an agent waits for that agent. For all others, a role that runs in Atelier comes first. If it does not run, an external agent gets the task if it takes the role that the plan step names, or the one that would do this work with **Auto**.

An external agent belongs to the person whose key it uses. The entry has this owner and whether the agent is shared, and the id of the agent has the owner in it, so two people can use the same name. What names an agent, such as a task or a thread, has this id. **Auto** and the affinity of a thread lead only to agents of the people who sent the work, because an agent works with the files and the key of its owner. Somebody else has to choose the agent, and it has to be shared.

External agents follow the same rules about project files, pages, and records as built-in ones. An agent that listed only roles that do not edit project files does not have to wait for them. Several listeners with the same name are one agent, so Atelier does not keep them from changing the same files.

## Who did what

Atelier saves who did something in two places:

- **On the content itself.** A page or a record has `createdBy` and `updatedBy`. An approval, an answer, a plan step, or a round of a grilling has the name of its own person as well, because several people can work on one record. These names are in the files of the workspace, so everybody with the repository can read them. They are optional: content from before the login loads as it is.
- **In a log on this machine.** `.local/activity.jsonl` has a line for each change of the content, and `access-log.jsonl` in the configuration folder of your user has one for each change of people, keys, extensions, trust, and saved model keys. The second file is for all workspaces of the machine, because they share the keys. **Keys and people** shows the lines of one key from both.

A name has the id of the person, the kind of key, and the id of the key. Atelier takes it from the key that somebody used, and drops a name that a client sends. For a built-in agent, it is the role with the key of its controller. Names count for neither drift nor revisions, so saving the same content as somebody else changes nothing for others.

A log is a file that every program of your user can change. It helps you find out what a key did, but it proves nothing against somebody who controls the machine.

## The login

Everybody who uses Atelier has a key. [How signing in works](signing-in.md) explains why, and this part says where it is in the code.

The area `access` of Core is the first one, and the others build on it. It knows people, keys, permissions, and extensions that an admin allowed, and it knows nothing of pages or agents.

```mermaid
flowchart LR
  accTitle: How a request is checked
  accDescr: A browser, a command, a controller, and an extension route all pass the gate of the server. The gate asks the access area, which reads the key registry of the account. Only then a use case runs, and it asks again before it saves.
  B[Browser] --> G
  C[Command line] --> G
  K[Controller, for a role] --> G
  G["Gate: does the key work, and may it do this?"] --> U[Use case]
  U -->|"may it save this?"| G
  G --> A[(Key registry of your user)]
  U --> W[(Workspace)]
```

- **One gate for everything.** Each route, command, and message of a WebSocket says what it needs, and one place compares that with the key. A route that says nothing still needs a permission, so a forgotten one is closed and not open.
- **Checked again inside.** A route of an extension calls Core with the rights of whoever asked. What it saves is checked there, so it cannot do more for somebody than they may do themselves.
- **Saved outside the project.** People and keys are in the configuration folder of your user, and not in `.atelier/`. Otherwise a `git pull` could bring an admin. They are for one machine, so each clone has people of its own.

A program of yours that calls `createAtelier` works on the files directly and has no login, because it has your rights already.

## The embedded Playbook

It is called Hyperagentic Software. Core knows it only through the same interface as every other Playbook.

| Part           | What it defines                                                                                                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phases         | Discover, Discuss, Model, Plan, and Impact                                                                                                                                                                |
| Records        | Decisions, questions, grillings, glossary terms, diagrams, sources, whether a problem needs a model and an impact page, a plan, a build report, measures with their results, and the tests of the project |
| Page types     | For example a problem brief, a decision log, a domain model, architecture boundaries, a plan, and an impact page. `atelier hyperagentic template list` lists them                                         |
| Rules          | When a page is aligned or settled, what an iteration keeps, and what `atelier validate` finds, such as an accepted decision without a page                                                                |
| Operations     | Apply an accepted decision to pages, grill a page in rounds, list all chains, ask for results of an impact page and save them, and import and describe tests                                              |
| Roles          | Architect, researcher, editor, engineer, implementer, and reviewer. The assistant is from Core                                                                                                            |
| Parts of pages | Lists and diagrams that a page can show with a placeholder, such as `[[hyperagentic:diagram:login]]`                                                                                                      |

### The test pyramid

The view **Tests** in Model describes how a project is tested, as the glossary describes its words. It shows the tests of a project by layer. Atelier judges no layer by its number of tests. What makes a test good is that it is fast, isolated, and precise, and each higher layer gives up some of that. So it asks for a reason for each test above the lowest layer, and shows what the height costs and which code only that layer runs.

All tests are in one record, because a run replaces them together. It has no code of them. The server reads that from the project when you open a test, and only from a file of tests that the record names.

### The chain of a problem

Each problem has a chain: the problem brief, its discussion, a model if it needs one, the steps of the plan, and an impact page if it needs one. The view **Chains** in Discover lists all of them and says what is missing first. The line above the text of a page shows its chain, and **By problem** in the sidebar groups the pages by their problems.

These links make a chain:

| Part       | What belongs to it                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Problem    | A page of the type Problem Brief                                                                                                       |
| Discussion | Pages in Discuss that have the slug of the problem in `dependsOn`                                                                      |
| Decision   | Records in `decisions` that have the slug in `problems`                                                                                |
| Model      | Pages in Model that have the slug of the discussion in `dependsOn`. If such a page also names problems there, it only counts for those |
| Plan       | Steps that name a page of the chain in `carriesOut`, and the reviews that depend on these steps                                        |
| Impact     | Pages of the type Impact that have the slug of the problem in `dependsOn`, with their measures                                         |

For example, customers are charged twice if a payment is retried. The page `charged-twice` describes this. The page `retry-once` has `dependsOn: ["charged-twice"]` and compares two solutions. You accept the decision "One key per payment", which has `problems: ["charged-twice"]`, and say that the problem needs neither a model nor an impact page. A step of the plan has `carriesOut: ["charged-twice"]`. When it is done, the chain is finished. You archive it, and both pages move into an iteration, together with the decision and the step.

A chain is finished if the problem is described and discussed, a decision about it is accepted, a needed model and a needed impact page exist, all of its steps are done, every goal is met, no question on its pages is open, and none of its pages is drifted. If you decide that the problem needs no work, it needs no model, no steps, and no impact page. The decision then has `noWork: true`. An open question, a drifted page, or a step that is already in the plan still keeps the chain open.

This decides the state of a page:

- A page in a chain is settled when its chain is finished. A page in several chains waits for all of them.
- A page in no chain is settled when the steps that name it are done. If no step names it, it stays open. You can still archive it without a reason: it is under **Other pages** in the dialog **Archive**, and `atelier page archive <slug>` does the same.
- The page of the plan is settled when all steps are done.

An iteration keeps the decisions and finished steps of its chains as they were, so you can still read them after somebody changed or deleted the records. The steps leave the plan with the last chain that needs them, also if the page of the plan stays. So do steps that are not done, if you archive a chain early. They are then only in the iteration and never count as done. Atelier archives nothing while an agent works on a part of it, or while a step that stays waits for an open one that would go.

If a chain comes back, its plan does not. The steps of the current plan stay as they are, and the iteration keeps the earlier plan. Its finished steps still count for the chain, until one of its pages changes. Then the chain shows that it changed since its last plan. New steps close that. If the change needs none, somebody says so with `noNewSteps: true` in the record of the chain, and that counts until the next change. Steps that were not done have to be planned again. An agent that plans this work gets the list of the earlier steps, with what came of them. The page of a plan that came back is about the plan in its iteration, and never about the current one.

If you delete a page instead, what only belongs to it goes too: decisions that it links to, questions that it shows or that were asked about it, its measures, and open steps of the plan. A deleted page means that the idea was bad, and agents would otherwise still follow its decisions. Something that another page or an iteration uses stays as it is. If something else still points to a decision or a question, such as another decision, a finished step, or a comment, it is marked as removed instead. It then no longer applies, but its text and your approval stay there to read. A decision that only the deleted one had replaced applies again. Finished steps stay in the plan, and no longer name the page, so that a new page with the same slug does not get their work. Atelier shows all of this before it deletes anything. If an accepted decision goes, an agent has to say where you decided that, as for an approval.

An open question or a proposed decision that only belongs to archived chains waits for nobody: it is not on the start page, and the sidebar does not count it. The iteration also keeps the build report, unless it is older than all steps that go into it. It is then about an earlier plan.

### Why impact belongs to a chain

A finished step only says that something was built. Whether the problem is smaller now is another question, and somebody has to ask it. So the answer is next to the problem, on a page of its chain, and not on one screen for the whole initiative, where nobody sees which problem a number is about.

An impact page is not always worth it. If you correct a typing error, there is nothing to measure. Somebody says for each problem whether it needs one, and the chain waits for this answer as it does for a model. If a chain has an impact page, its measures always count, also if the record says that it needs none.

#### When a result counts

A measure has a goal and a list of results. Atelier never changes a result, and only adds new ones. The newest one that counts decides whether the goal is met. A result counts if all of these are true:

- **It is from after the work.** It is newer than the last finished step for the problem. What you measured earlier shows how things were, and says nothing about the change. If somebody finishes another step later, the measures need new results. As long as no step is done, the newest result shows how things are now.
- **It is not from before the day in Not before.** Some effects take a while, such as fewer questions to support.
- **It is for the goal of now.** Each result keeps the goal that it was for. Atelier can compare the same number with a new limit, but not with a new unit or another text.

Atelier compares numbers itself. For a text, whoever measured says whether the goal is met, and the evidence says why. If an agent finds no result, its reason is shown, and no result is saved.

You can archive a chain whose goals are not met. Then you say why, and the iteration keeps your reason with what was missing. This is how a problem that did not get better stays visible, instead of looking finished.

### Approvals

Only you accept a decision. The Playbook checks this each time a decision is saved, no matter whether an agent, an operation, or the browser does it. The approval links to a comment, an answered question, a message in the console of an agent, or a quote, and keeps a copy of the words.

Accepting and applying are separate, so that you can accept several related decisions before any work starts. **Accept** only saves the decision, and **Accept and apply** also sends a task to update the pages that the decision affects. There is one exception. If you change a decision while an agent applies it, some pages can keep the earlier version, and **Accept** then sends a task to correct only these pages. So that this does not surprise you, the card of the proposed decision names them next to the button. An agent that saves the new version for you has to send the task itself. If it did not, the card of the accepted decision still names the pages, and has a button that sends the task.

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

An extension can do everything that you can do, and it is part of the project, so a `git pull` can bring one that you never saw. Atelier therefore runs only code that you allowed in the browser. It saves a hash of this code in your account and not in the project, where whoever wrote the extension could change it too. Before the server or the controller loads an extension, or puts it into the code for the browser, it calculates the hash again and compares. An agent can write an extension, but the commands that it uses cannot allow one.

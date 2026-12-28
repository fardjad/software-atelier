# Glossary

The words that Atelier uses in the browser, in commands, in code, and in this documentation. "You" is the person who uses Atelier.

This page is made from the glossary in Atelier's own workspace, and a test compares the two. Change a term there first, and then run `WRITE_GLOSSARY=1 bun test src/docs.test.ts`.

## Core

These words apply to every Playbook.

### Workspace

#### Artifact

A page or a record. Commands and extensions use this word for things that work the same for both, such as reconcile.

- The browser says page or record instead.

#### Atelier Impact

An overview of how the work in an initiative goes. It shows how fast agents pick up signals, how much is drifted, and whether plans reached their measures.

#### Change set

Edits to several pages and records that belong together and are saved together.

- If one edit is not possible, none is saved.

#### Drifted

Something changed that this page or record depends on, and nobody has checked yet whether it still fits. It stays drifted until somebody reconciles it.

Also called: drift.

- Saving a drifted page does not clear the mark.
- A drifted page is open.

#### Initiative

One larger effort in a workspace, such as building a product. It has its own pages, comments, records, agent settings, and iterations, and uses one Playbook.

- Work in one initiative does not change another.

#### Iteration

A finished round of work in the archive of an initiative. Closing an iteration moves the settled pages that you choose into it.

- Pages that are open or aligned stay where they are, unless nothing needs them and you add them yourself.
- Pages that the Playbook groups go together. If something that stays needs a page too, the page stays, and the iteration gets a copy.
- A settled page also stays if you do not choose it.
- Records, such as decisions, stay in the initiative.

#### Operation

A complete piece of work that an agent can do with one call, such as applying a decision to several pages. It checks everything before it saves. Core, the Playbook, and extensions define operations.

- If one check fails, an operation saves nothing.

#### Page

A Markdown document in a phase. It can have a parent page, and it can depend on other pages and records.

#### Page state

How far the work that a page describes is done. An open page still needs something, for example because it is drifted or there is no plan yet. The work for an aligned page is planned, but not done. The work for a settled page is done, and the page is ready for the archive.

Also called: open, aligned, settled.

- A page is open, aligned, or settled.
- Atelier works out the state. Nobody sets it. The Playbook has the rules.

#### Phase

A stage of an initiative, such as Discover or Plan. The Playbook defines the phases and their order.

- Every page belongs to one phase.

#### Reconcile

To confirm that a drifted page or record was checked against everything it depends on, and fits. In the browser, you can ask an agent to update it first and then reconcile it.

- Only reconcile what you checked.

#### Record

One structured entry in an initiative, such as a decision, a question, or a term in this glossary. It has fixed fields, and a page has free text.

- Every record belongs to one record collection.

#### Revision

The version of a page or record that somebody read. An agent sends it when it saves, so that Atelier notices if somebody else changed the same page in between.

- If somebody saves with an older revision, Atelier changes nothing.

#### Upgrade

The change of a workspace to the data format of a newer version. Atelier compares the versions when it opens the workspace. If the workspace is older, it stops and shows a prompt with all instructions, and your agent does the work.

#### Workspace

The `.atelier` folder of a project, with everything that Atelier saves for it. It contains one or more initiatives, and data that stays on your machine.

- The project around the folder, with its code and documentation, is not part of the workspace.

### Signals

#### Claim

The right of one agent to work on a task for a limited time. The agent renews it while it works. If it runs out, another agent can take the task.

- Only one agent has the claim on a task.
- An agent whose claim ran out cannot save a result for the task.

#### Comment

Feedback, a question, or an instruction about a page, a part of it, a record, or a place on the screen. An agent gets it once you send it.

- A comment is active until its task is done or you resolve it.
- If the quoted text of a comment is no longer on the saved page, the comment shows the **Unanchored** badge, `atelier validate` reports a warning (unless its task is running), and the next agent that receives it is told that the quote is from an earlier version.

#### Inbox

The messages from the agents of an initiative to you, about what they finished, could not do, or need from you.

- Each initiative has its own inbox.
- The inbox stays on your machine.

#### Listener

The command that waits for signals of one initiative for an external agent. It claims the next one and gives it to the agent.

- It names the agent and the initiative that it listens for.
- With Auto, it only gets tasks that no running built-in agent can do.

#### Queue

The comments that you collected and have not sent yet. You send them together as one signal.

- Comments for the workspace and for Self-Dev have separate queues.

#### Self-Dev mode

A mode for working on Atelier itself. You comment on parts of the screen instead of on pages, and an agent changes the code of Atelier.

#### Signal

What you send when you want something from an agent, such as comments, an answer, or a plan to execute. Agents and Atelier itself can send one too. It contains one or more tasks.

- A signal is for the workspace or for Self-Dev.
- Each task in a signal gets its own result.

#### Thread

A comment with its replies. Each reply is a task of its own. An instance that still has the thread in its context continues it.

### Agents

#### Agent

Who does the work: an instance of a role that Atelier runs, or an external agent that you run yourself. Instances of roles are also called built-in agents.

#### Auto

The default choice for who gets a task. It uses fixed rules, for example that comments go to the editor. The Playbook defines the rules.

#### Console

The interface of an instance in the browser. It is the terminal interface of Pi, so you can type messages and commands in it.

#### Context

Everything that an instance knows at the moment. It is cleared before an unrelated task group, when you ask for it, and when the idle time is over.

- The context of one instance is never passed to another one.

#### Controller

The process that runs the instances of one initiative. You start it in a terminal, and it connects to the web app.

- An initiative has at most one controller.

#### External agent

An agent that you run yourself, such as Claude Code. It listens through the CLI for one initiative, says who it is, and can say which roles it takes. It gets the tasks that you choose it for, and with Auto those of its roles that do not run in Atelier.

Also called: your own agent.

- Atelier does not know its cost.

#### Instance

A running copy of a role, such as editor-1, in its own process. It works on one task group at a time and is starting, idle, working, or waiting for you. A researcher that another agent sent can exceed the maximum.

- The number of instances stays between the minimum and maximum of the role, except for a researcher that another agent sent, and until running tasks end after you lower the maximum.
- An instance without a task costs nothing.
- The browser shows waiting as Needs you.

#### Message

Text that you type in a console. It redirects a working instance, waits until its tasks are done, or answers its question. To an idle instance, it is a new task.

#### Model access

The service, address, and key that a built-in agent uses to reach models. The roles of an initiative share one, and each role can have its own instead. The controller manages it.

- Instances and the browser never store the key.

#### Reload

An instance loads skills, MCP servers, and instructions again. Its context stays.

#### Restart

An instance is replaced by a new process with the same name and the current settings. Its context is emptied.

#### Result

What came of a task: whether it was done, failed, or was skipped, a short summary, and what changed. The next step of a plan receives the results of the steps it depends on.

- A task that waits for you has no result yet.

#### Role

The setup for one kind of work, such as the editor. It has system instructions, a model, tools, a cost limit, and a minimum and maximum number of instances. A plan step names one role. The Playbook defines most roles, and Core defines the assistant.

- A role does not run. Its instances do.
- An external agent can take one or more roles, but it brings its own model and tools.
- A role gives no rights. Its instructions say what it should do.
- It is not a skill. A skill is a set of instructions that an agent can load.

#### Routing

Choosing the role or external agent, and then the instance, for a task. It is your choice or the one that Auto finds. The task goes to an instance when one is free and the other rules allow it, for example when the steps it depends on are done.

- Fixed rules decide this, not a model.

#### Task

One thing that an agent is asked to do. It comes from a comment, an answer, an accepted decision, a source, a plan step, a finished execution, a question to the researcher, or a message to an idle instance.

- A task is ready, running, waiting, done, failed, or closed. The browser shows these as In line, Working, Needs you, Done, Not done, and Stopped.
- If you stop a task, it is closed. It is not given to another instance unless you send it again.

#### Task group

Tasks that one instance gets together, because you sent them together about the same page. A task on its own is a group of one.

- Each task in the group still gets its own result.
- Cost is counted for the group, because the tasks share a context.

### Extending Atelier

#### Alignment policy

The rules of a Playbook for page states, and for which changes in one phase make pages in another one drifted.

#### Archive policy

The rules of a Playbook for closing an iteration, such as which pages and records the archive keeps.

#### Completion criterion

A rule that shows whether a phase is complete, such as that every question is answered. The cover of the phase shows it.

#### Core

The part of Atelier that works with any Playbook. It saves the workspace, shows it in the browser, delivers signals, and runs agents.

- Core contains nothing that belongs to one Playbook.

#### Extension

A package or a folder in a project that adds something to Atelier, such as a Playbook, a view, an operation, a role, or a source for keys.

- An extension uses only the public interface of Atelier.

#### Page template

The starting point for a type of page. It has the first text, guidance for the author, and buttons for common signals.

#### Playbook

A way of working that Atelier can follow. It defines the phases, page templates, record collections, rules, operations, and roles of an initiative.

- Every initiative uses one Playbook.

#### Record collection

A list of structured records that a Playbook defines, such as decisions. Core saves, checks, and searches the records.

## Embedded Playbook

These words belong to the Playbook that comes with Atelier. Another Playbook can have its own instead.

#### Approval

The link from an accepted decision to what you did or said to accept it, such as a click, a comment, or an answer.

- An agent cannot accept a decision without one.

#### Build report

What came of a plan: what was built, which checks passed, what differs from the plan, and what is left.

- A new report replaces the one before it.

#### Chain

The way from a problem to its solution: the problem brief, its discussion, a model if it needs one, and the steps of the plan. A gap is what is missing in it, and Atelier shows the first one.

- Each problem has one chain. A page or a step can be in several.
- A chain is finished when it has no gap.
- If you decided that the problem needs no work, it needs neither a model nor steps.
- A finished chain goes into an iteration as a whole.

#### Check

Something that shows whether the work of a plan is right, such as a test. It passes or fails right after the work.

- It is not a measure. A measure shows whether the work helped.

#### Decision

A choice that the work builds on, with a verdict and the reasons for it. It is proposed until you accept it, and replaced once it no longer applies.

- Only you accept or replace a decision.
- A changed verdict of an accepted decision needs a new approval.
- A replaced decision names what applies instead, or says why it no longer applies.

#### Embedded Playbook

The Playbook that comes with Atelier, called Hyperagentic Software. It defines the phases Discover, Discuss, Model, and Plan, most of the roles, and all terms in this area.

Also called: Hyperagentic Software Playbook.

- It uses the same public interface as every other Playbook.

#### Execution

The steps of a plan that you sent together. Trying a step again continues its execution. If built-in agents did any of the steps, one more task at the end runs the checks of the plan and submits the build report.

#### Grilling

An agent questions you about a topic, one open point after the other, until everything about it is decided.

- The agent looks up facts itself, and asks you only for decisions.

#### Measure

A number that shows whether a plan achieved what you wanted, with a target and a time. Atelier Impact shows the results.

- It is not a check. A check shows whether the work is right.

#### One-way door

A decision that is hard to reverse, such as a data format that others rely on. The opposite is a cheap decision, which you can change later without much work.

#### Plan

The steps, constraints, checks, and measures for building something. Agents only start with it when you execute it.

- An initiative has at most one plan at a time.
- A plan names no models or agents.

#### Plan step

One part of a plan that can be checked on its own. It names one role, the pages that it carries out, and the steps that have to be done first.

- A step on hold is skipped.

#### Question

Something that only you can answer, saved as a record with options and usually a recommendation. Your answer goes back to whoever asked.

- A question is open or answered.

#### Source

Material that you or an agent added as evidence for the work, such as a note, a link, or a file.

#### Topic

What a decision is about, such as Signals and tasks. The list of decisions is grouped by topic.

- A decision has at most one topic.

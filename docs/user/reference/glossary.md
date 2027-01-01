# Glossary

The words that Atelier uses in the browser, in commands, in code, and in this documentation. "You" is the person who uses Atelier.

This page is made from the glossary in Atelier's own workspace, and a test compares the two. Change a term there first, and then run `WRITE_GLOSSARY=1 bun test test/docs.test.ts`.

## Core

These words apply to every Playbook.

### Workspace

#### Archive

To move pages out of their phases into a new iteration. You can unarchive them later.

- Something that is not ready needs a reason.

#### Artifact

A page or a record. Commands and extensions use this word for things that work the same for both, such as reconcile.

- The browser says page or record instead.

#### Change set

Edits to several pages and records that belong together and are saved together.

- If one edit is not possible, none is saved.

#### Core

The part of Atelier that works with any Playbook. It saves the workspace, shows it in the browser, delivers signals, and runs agents.

- Core contains nothing that belongs to one Playbook.

#### Documentation

The files about your project that Atelier shows and searches, such as those in `docs/`.

- They are not part of the workspace.

#### Drifted

Something changed that this page or record depends on, and nobody has checked yet whether it still fits. It stays drifted until somebody reconciles it.

Also called: drift.

- Saving a drifted page does not clear the mark.
- A drifted page is open.

#### Export

A website made from an initiative with `atelier export`. It shows everything in the initiative, and nobody can change anything or send signals there.

#### Initiative

One larger effort in a workspace, such as building a product. It has its own pages, comments, records, agent settings, and iterations, and uses one Playbook.

- Work in one initiative does not change another.

#### Iteration

What was archived together, in the archive of an initiative. It keeps the pages as they were, and you can unarchive them.

- You choose what goes into it. Everything that is ready is selected at first.
- Pages that the Playbook groups go together. If something that stays needs a page too, the page stays, and the iteration gets a copy.
- Decisions stay in the initiative. In Hyperagentic, the records of an archived chain, its measures, and its grillings go into the iteration.

#### Operation

A complete piece of work that an agent can do with one call. It checks everything before it saves. Core, the Playbook, and extensions define operations. In Hyperagentic, applying a decision to several pages is one.

- If one check fails, an operation saves nothing.

#### Page

A Markdown document in a phase. It can have a parent page, and it can depend on other pages and records.

#### Page state

How far the work that a page describes is done. An open page still needs something, for example because it is drifted or, in Hyperagentic, there is no plan yet. The work for an aligned page is planned, but not done. The work for a settled page is done, and the page is ready for the archive.

Also called: open, aligned, settled.

- A page is open, aligned, or settled.
- Atelier works out the state. Nobody sets it. The Playbook has the rules.
- In Hyperagentic, the pages of a chain are only settled when nothing is missing in the chain, also no result of a measure.

#### Page type

The kind of a page. It says which page template the page starts from. In Hyperagentic, problem brief is one.

- Every page has one page type.

#### Phase

A stage of an initiative, such as Discover or Plan in Hyperagentic. The Playbook defines the phases and their order.

- Every page belongs to one phase.

#### Playbook

A way of working that Atelier can follow. It defines the phases, page templates, record collections, rules, operations, and roles of an initiative.

- Every initiative uses one Playbook.

#### Reason

Why something was archived although it was not ready. The iteration shows it with what was missing.

- Only something that is archived has one. It goes away when the page comes back.

#### Reconcile

To confirm that a drifted page or record was checked against everything it depends on, and fits. In the browser, you can ask an agent to update it first and then reconcile it.

- Only reconcile what you checked.

#### Record

One structured entry in an initiative, such as a term in this glossary, or a decision or a question in Hyperagentic. It has fixed fields, and a page has free text.

- Every record belongs to one record collection.

#### Revision

The version of a page or record that somebody read. An agent sends it when it saves, so that Atelier notices if somebody else changed the same page in between.

- If somebody saves with an older revision, Atelier changes nothing.

#### Server

The process that serves one workspace. You start it with `atelier serve`. It gives the UI to your browser, runs the commands, and is the only one that saves changes while it runs.

Also called: Atelier server.

- Only one server can run for a workspace at a time.
- Where an MCP server could be meant too, we say Atelier server.

#### UI

What you see and use in the browser. The server sends it, and it asks the server for everything that it shows or changes.

#### Unarchive

To bring pages back from their iteration. In Hyperagentic, a chain comes back with its discussion, its model, and its impact pages, but without its plan.

#### Upgrade

The change of a workspace to the data format of a newer version. Atelier compares the versions when it opens the workspace. If the workspace is older, it stops and shows a prompt with all instructions, and your agent does the work.

#### Workspace

The `.atelier` folder of a project, with everything that Atelier saves for it. It contains one or more initiatives, and data that stays on your machine.

- The project around the folder, with its code and documentation, is not part of the workspace.

### Signals

#### Awaited record

A record that a task can wait for, such as a question in Hyperagentic.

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

#### Result

What came of a task: whether it was done, failed, or was skipped, a short summary, and what changed. In Hyperagentic, the next step of a plan receives the results of the steps it depends on.

- A task that waits for you has no result yet.

#### Result fields

What the result of a task has to say besides done, failed, or skipped. A task origin declares them, such as the checks of a plan step in Hyperagentic.

#### Self-Dev mode

A mode for working on Atelier itself. You comment on parts of the screen instead of on pages, and an agent changes the code of Atelier.

#### Series

Tasks that belong together: those sent together and their follow-ups. Their task origin hears when all of them are finished. In Hyperagentic it is called an execution.

#### Signal

What you send when you want something from an agent, such as comments, an answer, or, in Hyperagentic, a plan to execute. Agents and Atelier itself can send one too. It contains one or more tasks.

- A signal is for the workspace or for Self-Dev.
- Each task in a signal gets its own result.

#### Task

One thing that an agent is asked to do. It comes, for example, from a comment, an answer, or a message to an idle instance. Hyperagentic also makes tasks from sources, questions to the researcher, accepted decisions, plan steps, and finished executions.

- A task is ready, running, waiting, done, failed, or closed. The browser shows these as In line, Working, Needs you, Done, Not done, and Stopped.
- If you stop a task, it is closed. It is not given to another instance unless you send it again.

#### Task origin

What a task was made for, such as a comment, or a plan step in Hyperagentic. It gets the result of the task.

#### Thread

A comment with its replies. Each reply is a task of its own. An instance that still has the thread in its context continues it.

### Agents

#### Agent

Who does the work: an instance of a role that Atelier runs, or an external agent that you run yourself. Instances of roles are also called built-in agents.

#### Agent controller

The process that runs the instances of one initiative. You start it in a terminal with `atelier controller`, and it connects to the server.

- An initiative has at most one agent controller.

#### Auto

The default choice for who gets a task. It uses fixed rules that the Playbook defines. In Hyperagentic, for example, comments go to the editor.

#### Console

The interface of an instance in the browser. It is the terminal interface of Pi, so you can type messages and commands in it.

#### Context

Everything that an instance knows at the moment. It is cleared before an unrelated task group, when you ask for it, and when the idle time is over.

- The context of one instance is never passed to another one.

#### External agent

An agent that you run yourself, such as Claude Code. It listens through the CLI for one initiative, says who it is, and can say which roles it takes. It gets the tasks that you choose it for, and with Auto those of its roles that do not run in Atelier.

Also called: your own agent.

- Atelier does not know its cost.

#### Instance

A running copy of a role, such as editor-1, in its own process. It works on one task group at a time and is starting, idle, working, or waiting for you. A researcher that another agent sent can exceed the maximum.

- The number of instances stays between the minimum and maximum of the role, except for a researcher that another agent sent, and until running tasks end after you lower the maximum.
- An instance without a task costs nothing.
- The browser shows waiting as Needs you.

#### MCP server

A server that gives agents more tools through the Model Context Protocol. Built-in agents use the servers of your setup of Pi, and you sign in to them under **Agents > Connections**.

#### Message

Text that you type in a console. It redirects a working instance, waits until its tasks are done, or answers its question. To an idle instance, it is a new task.

#### Model access

The service, address, and key that a built-in agent uses to reach models. The roles of an initiative share one, and each role can have its own instead. The agent controller manages it.

- Instances and the browser never store the key.

#### Reload

An instance loads skills, MCP servers, and instructions again. Its context stays.

#### Restart

An instance is replaced by a new process with the same name and the current settings. Its context is emptied.

#### Role

The setup for one kind of work, such as the editor in Hyperagentic. It has system instructions, a model, tools, a cost limit, and a minimum and maximum number of instances. The Playbook defines most roles, and Core defines the assistant. In Hyperagentic, a plan step can name a role.

- A role does not run. Its instances do.
- An external agent can take one or more roles, but it brings its own model and tools.
- Its permissions come from lists of its own, never from whoever runs the controller. Nothing that a change in Git adds to them counts before an admin allows it.
- Its id starts with the id of the Playbook or the extension that brings it, such as `hyperagentic.editor`. A role of Core has no such prefix.
- It is not a skill.

#### Routing

Choosing the role or external agent, and then the instance, for a task. It is your choice or the one that Auto finds. The task goes to an instance when one is free and the other rules allow it, which in Hyperagentic includes that the steps before a plan step are done.

- Fixed rules decide this, not a model.

#### Skill

A set of instructions that an agent loads when a task needs it. Built-in agents get the skills of your project and of your setup of Pi.

#### Task group

Tasks that one instance gets together, for example because you sent them together about the same page, they are in the same thread, or they waited for the same answer. A task on its own is a group of one.

- Each task in the group still gets its own result.
- Cost is counted for the group, because the tasks share a context.

### Extending Atelier

#### Alignment policy

The rules of a Playbook for page states, and for which changes in one phase make pages in another one drifted, and for which pages belong together.

#### Archive policy

The rules of a Playbook for the archive, such as which pages belong together, what is missing, and what an iteration keeps.

#### Completion criterion

A rule that shows whether a phase is complete, such as, in Hyperagentic, that every question is answered. The cover of the phase shows it.

#### Extension

A package or a folder in a project that adds something to Atelier, such as a Playbook, a view, an operation, a role, or a source for keys. Pi, which runs the built-in agents, has extensions too. Those are something else, and `atelier role set-tools` calls one `extension:<name>`.

- An extension uses only the public interface of Atelier.

#### Page template

The starting point for a type of page. It has the first text, guidance for the author, and buttons for common signals.

#### Placeholder

A line `[[<id>:<kind>:<name>]]` on a page, where a Playbook or an extension shows something. The first part names which one shows it.

#### Record collection

A list of structured records that a Playbook defines, such as decisions. Core saves, checks, and searches the records.

## Sign-in

These words belong to Core as well. [How signing in works](../explanation/signing-in.md) explains how they fit together.

#### Admin

A person who can do anything in a workspace, except send work to another person's private agent. No role is above admin.

#### Allow list

What a person, key, or role may do: everything, or selected sets and single permissions.

#### Block list

Permissions taken away from a person, key, or role. It wins over the allow list.

#### Key

What a client sends with every request to say who it is. It works in one workspace and can be ended on its own.

#### Key registry

The list, kept outside the workspace, of people, keys, links, and what was allowed.

#### Permission

One thing that somebody may do, such as sending work to agents. Atelier looks it up for every request.

#### Permission set

A named group of permissions that you give at once. Core, a Playbook, or an extension defines it.

#### Person

Somebody who can sign in to a workspace. They have rights there, and their keys act for them.

#### Sender

The person or role that waiting work comes from. The work waits if they may no longer send it.

#### Sign-in link

A link that works once and gives a browser a key of its own.

#### Signing key

The secret with which the server signs keys, so that it can tell its own from others. Replacing it ends every key.

## Embedded Playbook

These words belong to the Playbook that comes with Atelier. Another Playbook can have its own instead.

### Playbook

#### Embedded Playbook

The Playbook that comes with Atelier, called Hyperagentic Software. It defines the phases Discover, Discuss, Model, and Plan, most of the roles, and all terms in this area.

Also called: Hyperagentic Software Playbook.

- It uses the same public interface as every other Playbook.

### Chains

#### Chain

The way from a problem to its solution: the problem brief, its discussion, a model if it needs one, the decisions and questions about the problem, the steps of the plan, and an impact page if it needs one. A gap is what is missing in it, such as an open question, a decision that waits for you to accept it, no accepted decision, or a goal that is not met. Atelier shows the first gap.

- Each problem has one chain. A page or a step can be in several.
- A chain is finished, and ready for the archive, when it has no gap.
- If you decided that the problem needs no work, it needs neither a model nor new steps. A step that is already in the plan keeps the chain open until it is done.
- A chain is archived as a whole. If it has a gap, that needs a reason.

#### Problem

A page of the type problem brief. Chains, decisions, and steps refer to it.

#### Ready

A chain is ready if nothing is missing in it. It can be archived without a reason.

#### Source

Material that you or an agent added as evidence for the work, such as a note, a link, or a file.

### Decisions

#### Approval

The link from a decision to what you did or said to decide it, such as a click, a comment, or an answer. You need one to accept a decision, to replace it, and to add "no work" to an accepted one.

- An agent cannot accept a decision without one.

#### Decision

A choice that the work builds on, with a verdict, the reasons for it, and what it costs to reverse. It names the problems that it is about, and can say that they need no work. It is proposed until you accept it, and replaced once it no longer applies.

- Only you accept or replace a decision.
- A changed verdict of an accepted decision needs a new approval.
- A replaced decision names what applies instead, or says why it no longer applies.

#### One-way door

A decision that is hard to reverse, such as a data format that others rely on. The opposite is called Cheap: a decision that you can change later without much work.

#### Question

Something that only you can answer, saved as a record. It can have options and a recommendation, and a free-text question has none. Your answer goes back to whoever asked.

- A question is open or answered.

#### Topic

What a decision is about, such as Signals and tasks. The list of decisions is grouped by topic.

- A decision has at most one topic.

### Plans

#### Build report

What came of a plan: what was built, which checks passed, what differs from the plan, and what is left.

- A new report replaces the one before it.

#### Check

Something that shows whether the work of a plan is right, such as a test. Right after the work, it passes or fails, or it is not run.

- It is not a measure. A measure shows whether the work helped.

#### Earlier plan

The plan in an iteration that carried out a page which came back. The page links to it, so that a new plan can take it into account.

#### Execution

The steps of a plan that you sent together. Trying a step again continues its execution. If built-in agents did any of the steps, or several agents of your own did them, one more task at the end runs the checks of the plan and submits the build report.

#### Plan

The steps, constraints, and checks for building something. Agents only start with it when you execute it.

- An initiative has at most one plan at a time.
- A plan names no models or agents.

#### Plan step

One part of a plan that can be checked on its own. It can name a role, the pages that it carries out, and the steps that have to be done first.

- A step on hold is skipped.

#### Review

A step that checks other steps and can send them back, in rounds.

### Impact

#### Goal

The result that you want from a measure: a number with a direction and a unit, such as at most 5 seconds, or a text.

#### Impact page

A page in the phase Impact. It says what should get better for one or more problems, and has the measures that show whether it did.

- It belongs to the chain of each problem that it names.
- A chain only needs one if somebody says so, or if it has one already.

#### Measure

One thing on an impact page that somebody can find out, with a goal. It can have a prompt that tells an agent how to find it.

- It is not a check. A check shows whether the work is right.

#### Measure result

What a measure came to at one moment, with its evidence and who found it. In the browser, it is called result for short.

- Earlier results stay, with the goal that they were for.
- Once a step for the problem is done, only a result from after it counts.

#### Update

Runs the prompts of the measures of an impact page. Agents add a result to each, or say why they found none.

### Grilling

#### Fresh check

A round by an agent that did not take part, which decides whether a grilling is finished.

#### Grilling

An agent questions you about a topic, one open point after the other, until everything about it is decided.

- The agent looks up facts itself, and asks you only for decisions.

#### Grilling round

One pass of a grilling, with what it found and asked.

### Tests

#### Test layer

One part of the test pyramid, such as unit or end-to-end. It says how much of the system is real in a test, and so how fast and how certain its result is.

#### Test pyramid

All tests of a project, in layers. The lowest ones are fast and depend on nothing else. Each higher layer gives up some of that, and shows something that no lower one can.

- No layer has a right number of tests. A test above the lowest layer needs a reason.

---
slug: glossary-review
type: note
phase: discuss
order: 5
dependsOn:
  - a-page-whose-sources-changed-is-drifted
  - we-say-signal-everywhere
  - terms-for-extension-authors-have-an-area
  - the-glossary-has-five-areas
  - the-glossary-gets-the-missing-terms
title: Glossary proposal
summary: The new glossary, and the texts that changed so that Atelier uses the
  same words everywhere.
updatedAt: 2026-12-27T18:31:34.496Z
---

You approved this proposal, and all of it is done. The glossary has the new terms, and the browser, the documentation, and the instructions of the agents use the same words.

## What got better

- The glossary goes from 35 to 57 terms, and every term says in plain words what it means.
- Wrong and stale definitions are corrected, such as those of Signal, Task, Result, and the embedded Playbook.
- Each thing has one name. You send a signal, and a page whose sources changed is drifted.
- The area shows who owns a term. Everything from the built-in Playbook is in Hyperagentic.
- Workspace means one thing: the `.atelier` folder.
- Page state explains open, aligned, and settled in one place.

## The new glossary

### Workspace (12)

What you work in, and how pages and records change. Core owns these terms.

| Term | Definition | Always true | Change |
| --- | --- | --- | --- |
| Atelier Impact | An overview of how the work in an initiative goes. It shows how fast agents pick up signals, how much is drifted, and whether plans reached their measures. |  | Rewritten |
| Change set | Edits to several pages and records that belong together and are saved together. | If one edit is not possible, none is saved. | New |
| Drifted | Something changed that this page or record depends on, and nobody has checked yet whether it still fits. It stays drifted until somebody reconciles it. | Saving a drifted page does not clear the mark. A drifted page is open. | Was Artifact Drift. Rewritten |
| Initiative | One larger effort in a workspace, such as building a product. It has its own pages, comments, records, agent settings, and iterations, and uses one Playbook. | Work in one initiative does not change another. | Rewritten |
| Iteration | A finished round of work in the archive of an initiative. Closing an iteration moves all settled pages into it. | Pages that are open or aligned stay where they are. Records, such as decisions, stay in the initiative. | New |
| Operation | A complete piece of work that an agent can do with one call, such as applying a decision to several pages. It checks everything before it saves. Core, the Playbook, and extensions define operations. | If one check fails, an operation saves nothing. | New |
| Page | A Markdown document in a phase. It can have a parent page, and it can depend on other pages and records. |  | Rewritten |
| Page state | How far the content of a page is carried out. An open page still needs work, for example because it is drifted or there is no plan yet. An aligned page matches the plan, and the plan is not finished. A settled page is carried out and ready for the archive. | A page is open, aligned, or settled. Atelier works out the state. Nobody sets it. The Playbook has the rules. | New |
| Phase | A stage of an initiative, such as Discover or Plan. The Playbook defines the phases and their order. | Every page belongs to one phase. | Rewritten |
| Reconcile | To confirm that a drifted page or record was checked against everything it depends on, and fits. The Align button in the browser asks an agent to update it first. | Only reconcile what you checked. | New |
| Revision | The version of a page or record that somebody read. An agent sends it when it saves, so that Atelier notices if somebody else changed the same page in between. | If somebody saves with an older revision, Atelier changes nothing. | New |
| Workspace | The `.atelier` folder of a project, with everything that Atelier saves for it. It contains one or more initiatives, and data that stays on your machine. | The project around the folder, with its code and documentation, is not part of the workspace. | New |

### Signals (8)

How you and agents reach each other. Core owns these terms.

| Term | Definition | Always true | Change |
| --- | --- | --- | --- |
| Claim | The right of one agent to work on a task for a limited time. The agent renews it while it works. If it runs out, another agent can take the task. | Only one agent has the claim on a task. An agent whose claim ran out cannot save a result for the task. | New |
| Comment | Feedback, a question, or an instruction about a page, a part of it, a record, or a place on the screen. An agent gets it once you send it. | A comment is active until its task is done or you resolve it. | New |
| Inbox | The messages from agents to you, about what they finished, could not do, or need from you. | The inbox stays on your machine. | New |
| Listener | The command that waits for signals for an external agent. It claims the next one and gives it to the agent. | While a controller runs, the listener only gets the tasks that no built-in agent handles. | New |
| Queue | The comments that you collected and have not sent yet. You send them together as one signal. | Comments for the workspace and for Self-Dev have separate queues. | New |
| Self-Dev mode | A mode for working on Atelier itself. You comment on parts of the screen instead of on pages, and an agent changes the code of Atelier. |  | Rewritten |
| Signal | What you send when you want something from an agent, such as comments, an answer, or a plan to execute. Agents and Atelier itself can send one too. It contains one or more tasks. | A signal is for the workspace or for Self-Dev. Each task in a signal gets its own result. | Rewritten |
| Thread | A comment with its replies. Each reply is a task of its own. An instance that still has the thread in its context continues it. |  | Moved from Agents |

### Agents (16)

Who does the work. Core owns these terms, and the definition says where the Playbook decides.

| Term | Definition | Always true | Change |
| --- | --- | --- | --- |
| Agent | A named setup for certain kinds of work, such as the editor. It has system instructions, capabilities, a model, and a minimum and maximum number of instances. The Playbook defines most agents, and Core defines the assistant. | An agent does not run. Its instances do. | Without the other name agent type, worker |
| Auto | The default choice of an agent. It uses fixed rules, for example that comments go to the editor. The Playbook defines the rules. |  | Corrected |
| Capability | The name of a kind of work, such as author or implement. An agent has one or more, and a plan step needs exactly one. It also says whether the work edits project files. The Playbook defines the capabilities. | A capability is a label and gives no rights. It is not a skill. A skill is a set of instructions that an agent can load. | Corrected |
| Console | The interface of an instance in the browser. It is the terminal interface of Pi, so you can type messages and commands in it. |  | None |
| Context | Everything that an instance knows at the moment. It is cleared before an unrelated task group, when you ask for it, and when the idle time is over. | The context of one instance is never passed to another one. | Without the other name session |
| Controller | The process that runs the instances of one initiative. You start it in a terminal, and it connects to the web app. | An initiative has at most one controller. | None |
| External agent | An agent that you run yourself, such as Claude Code. It listens through the CLI and gets the tasks that no built-in agent handles. | Atelier does not know its cost. | None |
| Instance | A running copy of an agent, such as editor-1, in its own process. It works on one task group at a time and is starting, idle, working, or waiting for you. A scout that another agent sent can exceed the maximum. | The number of instances stays between the minimum and maximum of the agent, except for a scout that another agent sent, and until running tasks end after you lower the maximum. An instance without a task costs nothing. The browser shows waiting as Needs you. | Corrected |
| Message | Text that you type in a console. It redirects a working instance, waits until its tasks are done, or answers its question. To an idle instance, it is a new task. |  | Without the other name chat |
| Model access | The service, address, and key that an agent uses to reach models. The agents of an initiative share one, and each agent can have its own instead. The controller manages it. | Instances and the browser never store the key. | None |
| Reload | An instance loads skills, MCP servers, and instructions again. Its context stays. |  | None |
| Restart | An instance is replaced by a new process with the same name and the current settings. Its context is emptied. |  | None |
| Result | What came of a task: whether it was done, failed, or was skipped, a short summary, and what changed. The next step of a plan receives the results of the steps it depends on. | A task that waits for you has no result yet. | Corrected |
| Routing | Choosing the agent and then the instance for a task. The agent is your choice or the one that Auto finds. The task goes to an instance when one is free and the other rules allow it, for example when the steps it depends on are done. | Fixed rules decide this, not a model. | None |
| Task | One thing that an agent is asked to do. It comes from a comment, an answer, an accepted decision, a source, a plan step, a finished execution, an upgrade of the workspace, a question to the scout, or a message to an idle instance. | A task is ready, running, waiting, done, failed, or closed. The browser shows these as In line, Working, Needs you, Done, Not done, and Stopped. If you stop a task, it is closed. It is not given to another instance unless you send it again. | Corrected. Without the other name work item |
| Task group | Tasks that one instance gets together, because you sent them together about the same page. A task on its own is a group of one. | Each task in the group still gets its own result. Cost is counted for the group, because the tasks share a context. | None |

### Hyperagentic (12)

The terms of the built-in Playbook.

| Term | Definition | Always true | Change |
| --- | --- | --- | --- |
| Approval | The link from an accepted decision to what you did or said to accept it, such as a click, a comment, or an answer. | An agent cannot accept a decision without one. | New |
| Build report | What came of a plan: what was built, which checks passed, what differs from the plan, and what is left. | A new report replaces the one before it. | New |
| Check | Something that shows whether the work of a plan is right, such as a test. It passes or fails right after the work. | It is not a measure. A measure shows whether the work helped. | New |
| Decision | A choice that the work builds on, with a verdict and the reasons for it. It is proposed until you accept it. | Only you accept a decision. A changed verdict of an accepted decision needs a new approval. | New |
| Embedded Playbook | The Playbook that comes with Atelier, called Hyperagentic Software. It defines the phases Discover, Discuss, Model, and Plan, most of the agents, and all terms in this area. | It uses the same public interface as every other Playbook. | Rewritten |
| Execution | The steps of a plan that you sent together. Trying a step again continues its execution. If built-in agents did any of the steps, one more task at the end runs the checks of the plan and submits the build report. |  | Corrected. Moved from Agents |
| Measure | A number that shows whether a plan achieved what you wanted, with a target and a time. Atelier Impact shows the results. | It is not a check. A check shows whether the work is right. | New |
| One-way door | A decision that is hard to reverse, such as a data format that others rely on. The opposite is a cheap decision, which you can change later without much work. |  | New |
| Plan | The steps, constraints, checks, and measures for building something. Agents only start with it when you execute it. | An initiative has at most one plan at a time. A plan names no models or agents. | New |
| Plan step | One part of a plan that can be checked on its own. It has one capability and lists the steps that have to be done first. | A step on hold is skipped. | New |
| Question | Something that only you can answer, saved as a record with options and usually a recommendation. Your answer goes back to whoever asked. | A question is open or answered. | New |
| Source | Material that you or an agent added as evidence for the work, such as a note, a link, or a file. |  | New |

### Extending Atelier (9)

Only for people who write a Playbook or an extension.

| Term | Definition | Always true | Change |
| --- | --- | --- | --- |
| Alignment policy | The rules of a Playbook for page states, and for which changes in one phase make pages in another one drifted. |  | Rewritten |
| Archive policy | The rules of a Playbook for closing an iteration, such as which pages and records the archive keeps. |  | Rewritten |
| Completion criterion | A rule that shows whether a phase is complete, such as that every question is answered. The cover of the phase shows it. |  | Was Phase Completion Criterion. Rewritten |
| Core | The part of Atelier that works with any Playbook. It saves the workspace, shows it in the browser, delivers signals, and runs agents. | Core contains nothing that belongs to one Playbook. | Rewritten |
| Document template | The starting point for a type of page. It has the first text, guidance for the author, and buttons for common signals. |  | Rewritten |
| Extension | A package or a folder in a project that adds something to Atelier, such as a Playbook, a view, an operation, an agent, or a source for keys. | An extension uses only the public interface of Atelier. | Rewritten |
| Migration policy | The steps of a Playbook that upgrade an initiative from an older version. Atelier does the simple ones itself and sends a signal for those that need judgment. |  | Rewritten |
| Playbook | A way of working that Atelier can follow. It defines the phases, templates, record collections, rules, operations, and agents of an initiative. | Every initiative uses one Playbook. | Rewritten |
| Record collection | A list of structured records that a Playbook defines, such as decisions. Core saves, checks, and searches the records. |  | Rewritten |

## Texts that changed

| Where | Before | Now |
| --- | --- | --- |
| Button at the top of the browser | 3 Unaligned · Align | 3 Drifted · Align |
| Filter and badge for decisions | Unaligned | Drifted |
| Phase overview of decisions | 2 open or unaligned | 2 open or drifted |
| Atelier Impact, Docs in Sync | 3 need sync | 3 drifted |
| Button on a decision log | Reconcile Stale Decisions | Reconcile Drifted Decisions |
| Agents, when no controller runs | An agent that you run yourself gets all requests | An agent that you run yourself gets all signals |
| Description of the assistant | Small mixed requests | Small mixed tasks |
| Documentation and `SKILL.md` | Outdated mark, and request for something that you send | Drifted, and signal or task |
| Instructions of the agents | A revision is outdated | A revision is no longer current |
| Result of the operation `apply-change-set` | Field `outdated` | Field `drifted` |
| Result of the operation `incorporate-decision` | Field `stillOutdated` | Field `stillDrifted` |

The two renamed fields can break a script that reads them. Version 0.2.0 still has the old names, so the next release has to mention this.

## What stayed the same

- The commands, such as `atelier drift` and `atelier reconcile`, and the operation `request-decision-task`.
- Request, where it means a call to a model or a web server.
- Archived pages, because they describe the past.

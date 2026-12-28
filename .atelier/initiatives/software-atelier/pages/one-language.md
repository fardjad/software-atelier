---
slug: one-language
type: note
phase: discuss
order: 6
dependsOn:
  - we-say-signal-everywhere
  - a-page-whose-sources-changed-is-drifted
  - addresses-contain-the-initiative
  - commands-start-with-the-thing
  - the-plan-lists-the-new-command-names
  - the-upgrade-gate-blocks-every-command
  - upgrades-are-a-gate-with-a-prompt
  - the-upgrade-prompt-has-all-instructions
  - only-changed-data-needs-an-upgrade
  - a-playbook-has-its-own-commands-and-routes
  - the-embedded-playbook-is-called-hyperagentic
  - an-initiative-has-a-readable-id
  - old-names-are-removed-at-once
  - what-a-playbook-adds-is-recognizable
  - we-say-page-everywhere
  - the-align-button-becomes-reconcile
  - there-is-one-command-for-each-thing
  - artifact-and-record-and-grilling-are-terms
  - decisions-have-readable-names
  - replaced-decisions-have-their-own-status
  - placeholders-name-the-playbook-and-the-kind
title: One language everywhere
summary: How the code, all interfaces, and the documentation get the same words
  as the glossary.
updatedAt: 2026-12-27T23:04:28.921Z
---

The glossary has one word for each thing, but the code and the interfaces still use older ones. This proposal brings everything in line: code, stored files, CLI, HTTP interface, extension interface, browser, agent instructions, and documentation.

[[hyperagentic:block:phase-questions]]

## What does not match

| Glossary | Other names in use today | Where | Then |
| --- | --- | --- | --- |
| Page | Document, doc, `PageDocument`, `docType`, `DocumentTemplate` | Code, browser, extension interface | `Page`, `pageType`, `PageTemplate` |
| Initiative | `WorkspaceConfig`, `WorkspaceSnapshot`, `workspace.json`, `update-config`, `/api/config` | Everywhere. These hold one initiative, not the workspace | `Initiative`, `InitiativeSnapshot`, `initiative.json`, a command and a route for the initiative |
| Page state | `IterationState`, `iterationStates` | Code, HTTP interface | `PageState`, `pageStates` |
| Drifted | Stale, fresh, not aligned, need sync, upstream changed | Code, browser, results of commands | `drifted`, `upToDate`, `driftReasons` |
| Reconcile | Align, sync | Browser, code | `Reconcile`. Aligned is only a page state |
| Signal, task | A signal has items and, next to them, tasks. Its status is pending, acknowledged, or completed | Code, stored files, output of the listener | A signal has tasks. Its status is ready, claimed, waiting, or done |
| Queue | Batch, flush | Browser, code, HTTP interface | `queue`, and `/api/comments/send` |
| Claim | Lease, acknowledge, pickup | CLI, code, Atelier Impact | `--claim-for <minutes>`, `claimedAt` |
| Thread | Conversation | Code, what agents receive | `thread` |
| Iteration | Archive, history, `archive close` | CLI, browser, code | `iteration close`, and Iterations as the label |
| Measure | Hypothesis measure, impact measure, metric, telemetry | Code, browser | `Measure` |
| Atelier Impact | Impact report, workflow telemetry. Its verdict is easy to confuse with the verdict of a decision | CLI, code, browser | `impact`, and `outcome` for the verdict |
| Decision, source, glossary | Living Decisions, Discovery Sources, Living Glossary | Browser, code | Decisions, Sources, Glossary |
| One-way door | Reversal cost `hard` | Stored files, code | `one-way` |
| Embedded Playbook | Built-in playbook, default playbook | Code | `EMBEDDED_PLAYBOOK` |
| Completion criterion | Phase completion criterion, front page | Code | `CompletionCriterion`, `cover` |

Some words stay, because they mean something else there. Examples are a request to a web server, a document in the code of a browser, and a session of Pi.

## Two changes that are more than a new name

### A signal only has tasks

Today a signal stores what you asked for in items, and the work in a separate list of tasks. Both lists must always match. In the new model, each task contains what you asked for. This removes a source of errors, and it is what the glossary says.

### The initiative and the workspace are separate

Today one type called workspace holds the settings of one initiative. In the new model, the workspace is only the folder with its initiatives. Each initiative has its own settings, pages, and records.

## Addresses name the initiative

Today `/pages/one-language` opens that page in the initiative that the browser tab shows. If you send the link to another tab, it can open another initiative. Programs have the same problem, because a hidden header chooses the initiative for them.

| What | Today | Then |
| --- | --- | --- |
| A page | `/pages/one-language` | `/initiatives/software-atelier/pages/one-language` |
| A list, such as the glossary | `/views/glossary` | `/initiatives/software-atelier/views/glossary` |
| Agents | `/agents/settings/editor` | `/initiatives/software-atelier/agents/settings/editor` |
| An archived page | `/archive/<iteration>/pages/<page>` | `/initiatives/software-atelier/iterations/<iteration>/pages/<page>` |
| Data for programs | `/api/pages` and a header | `/api/initiatives/software-atelier/pages` |
| Documentation of the project | `/docs/…` | Stays, because all initiatives share it |

### The id of an initiative

An initiative gets a readable id, and it is used everywhere: in addresses, commands, routes, results, and the name of the folder.

- Atelier makes it from the title when you create the initiative, and you can choose another one with `--id`.
- It is unique in the workspace. If it is taken, Atelier says so and asks for another one.
- It stays the same when you change the title, so links and commands keep working.
- This initiative changes from `ws-1ed594dc` to `software-atelier`.

### What happens to links

The start address opens the initiative that is open. Links between pages do not change, because they contain only the page. Bookmarks from today stop working.

## What comes from a Playbook

A Playbook is a command and a route of its own. Everything that it registers is there, and nothing of it is between the commands of Core.

| What a Playbook registers | Today | Then |
| --- | --- | --- |
| Operations | `atelier operation run incorporate-decision` | `atelier hyperagentic incorporate-decision` |
| Records | `atelier record get --collection decisions <id>` | `atelier hyperagentic record get decisions <id>` |
| Page templates | `atelier list-templates` | `atelier hyperagentic template list` |
| Phases | `atelier outline` | `atelier hyperagentic phase list`. The outline still shows the phases |
| Roles | `atelier agents list` | `atelier role list` shows all roles in groups, one for Core and one for each Playbook, because Core runs all of them. `atelier agent list` shows your own agents |
| Routes for records | `/api/records/decisions` | `/api/initiatives/<initiative>/playbooks/hyperagentic/records/decisions` |
| Routes of its own | `/api/ext/hyperagentic-software/…` | `/api/initiatives/<initiative>/playbooks/hyperagentic/…` |
| Tools of built-in agents | `atelier_incorporate_decision` | `hyperagentic_incorporate_decision` |
| Kinds of signals, roles, and page types in results | `"action": "execute-plan"` | A field next to it, `"playbook": "hyperagentic"` |
| Problems found by `validate` | Some name the Playbook | Each one says who found it |
| Blocks and diagrams in the text of pages | `[[block:phase-questions]]`, `[[diagram:login]]` | `[[hyperagentic:block:phase-questions]]`, `[[hyperagentic:diagram:login]]` |

`atelier hyperagentic --help` lists everything from the Playbook. An extension works the same way with its own id. An id that is already a command of Core is refused.

Operations of Core stay at `atelier operation run`, for example `apply-change-set`. Pages also stay with Core, because every Playbook has them.

The browser keeps short labels such as Decisions. It names the Playbook where you choose or manage something, such as in the sidebar, the settings of roles, and the list of templates. The documentation and `atelier --skill` have separate parts for Core and for each Playbook.

Ids of single pages and records stay as they are.

## How the work goes

The steps, commands, and routes are in the plan [One language everywhere: plan](page:one-language-plan).

## Risks

| Risk | What we do |
| --- | --- |
| A conversion damages a workspace | Commit or copy it first, and compare the numbers of pages, records, comments, and iterations afterwards |
| Atelier opens a workspace that is not converted | It stops and shows the prompt for the upgrade |
| An agent converts something wrong | The instructions start with a copy, and end with a check of the workspace |
| Agents use old commands from memory | The instructions and the help text only have the new ones |
| Running agents lose work | Stop the controller, and finish all signals, before the stored files change |
| Links in archived pages break | Links between pages contain only the page, so they still work. Complete addresses that somebody wrote into a text are changed with the upgrade |

## What stays the same

- Ids of pages and records, and the text of archived pages. Decisions already have their new names. Each id is the title in lowercase with dashes. Decisions that no longer apply have the status replaced.
- What Atelier can do. If we find something that should work differently, it goes to the page with open problems.

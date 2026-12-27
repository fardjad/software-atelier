---
slug: one-language
type: note
phase: discuss
order: 6
dependsOn:
  - dec-glossary-apply
  - dec-glossary-signal
  - dec-glossary-drifted
  - dec-names-address
  - dec-names-cli
  - dec-names-commands
  - dec-names-gate
  - dec-names-migrate
  - dec-names-old
  - dec-names-owner
  - dec-names-page
  - dec-names-reconcile
  - dec-names-terms
title: One language everywhere
summary: How the code, all interfaces, and the documentation get the same words
  as the glossary.
updatedAt: 2026-12-27T17:40:47.818Z
---

The glossary has one word for each thing, but the code and the interfaces still use older ones. This proposal brings everything in line: code, stored files, CLI, HTTP interface, extension interface, browser, agent instructions, and documentation.

[[block:phase-questions]]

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
| A page | `/pages/one-language` | `/initiatives/<initiative>/pages/one-language` |
| A list, such as the glossary | `/views/glossary` | `/initiatives/<initiative>/views/glossary` |
| Agents | `/agents/settings/editor` | `/initiatives/<initiative>/agents/settings/editor` |
| An archived page | `/archive/<iteration>/pages/<page>` | `/initiatives/<initiative>/iterations/<iteration>/pages/<page>` |
| Data for programs | `/api/pages` and a header | `/api/initiatives/<initiative>/pages` |
| Documentation of the project | `/docs/…` | Stays, because all initiatives share it |

The start address opens the initiative that is open. Links between pages do not change, because they contain only the page. Bookmarks from today stop working.

## What comes from a Playbook

Everything that a Playbook or an extension registers has to be recognizable, in every interface. The last column shows the form that I recommend. The question above decides it.

| What a Playbook registers | Where you see it | Today | Then |
| --- | --- | --- | --- |
| Operations | Commands, tools of agents | `incorporate-decision` | `hyperagentic/incorporate-decision` |
| Record collections | Commands, routes, search | `decisions` | `hyperagentic/decisions` |
| Page types and templates | Commands, pages | `decision-log` | `hyperagentic/decision-log` |
| Phases | Commands, browser | `discuss` | `hyperagentic/discuss` in lists and results. The short name is enough as an option, because an initiative has only one Playbook |
| Agents and capabilities | Commands, plans, browser | `architect`, `implement` | `hyperagentic/architect`, `hyperagentic/implement` |
| Kinds of signals | What agents receive | `execute-plan` | `hyperagentic/execute-plan` |
| Problems found by `validate` | Commands, browser | Some name the Playbook, some do not | Every one says who found it |
| Views, blocks, and embeds | Browser, text of pages | `glossary`, `phase-questions` | `hyperagentic/glossary`, `hyperagentic/phase-questions` |
| Routes | HTTP interface | `/api/ext/<id>/` | Stays, because it already names the Playbook |

An extension that adds to a Playbook uses its own id, so you can tell the two apart. Core stays without a prefix, for example `apply-change-set` and `assistant`.

The browser keeps short labels such as Decisions. It names the Playbook where you choose or manage something, such as in the sidebar, the settings of agents, and the list of templates. The documentation and `atelier --skill` have separate parts for Core and for each Playbook.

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

- Ids of pages, records, and initiatives, and the text of archived pages.
- What Atelier can do. If we find something that should work differently, it goes to the page with open problems.

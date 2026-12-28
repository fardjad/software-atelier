---
slug: one-language-plan
type: executable-plan
phase: plan
order: 10
dependsOn:
  - one-language
  - you-can-change-a-connected-agent
  - roles-replace-built-in-agents
  - each-plan-step-names-one-role
  - local-data-has-the-id-and-the-creation-time
  - an-external-agent-works-for-one-initiative
  - every-listener-names-its-agent
  - each-initiative-has-its-own-inbox
  - only-you-create-an-initiative
  - playbooks-bring-their-own-views
  - an-unknown-command-says-where-to-look
  - the-controller-route-names-the-initiative
  - extensions-without-a-playbook-have-their-own-place
  - local-data-has-its-own-version
  - upgrade-is-the-word-for-new-data-formats
  - placeholders-name-the-playbook-and-the-kind
  - saved-keys-belong-to-a-project-folder
  - replaced-decisions-have-their-own-status
  - decisions-have-readable-names
  - only-changed-data-needs-an-upgrade
  - the-upgrade-gate-blocks-every-command
  - the-upgrade-prompt-has-all-instructions
  - what-a-playbook-adds-is-recognizable
  - a-playbook-has-its-own-commands-and-routes
  - there-is-one-command-for-each-thing
  - the-embedded-playbook-is-called-hyperagentic
  - the-plan-lists-the-new-command-names
  - an-initiative-has-a-readable-id
  - addresses-contain-the-initiative
  - upgrades-are-a-gate-with-a-prompt
  - old-names-are-removed-at-once
  - artifact-and-record-and-grilling-are-terms
  - we-say-page-everywhere
  - the-align-button-becomes-reconcile
  - commands-start-with-the-thing
title: "One language everywhere: plan"
summary: Fourteen steps that bring the code, all interfaces, and the
  documentation in line with the glossary.
updatedAt: 2026-12-27T23:46:35.993Z
---

This plan carries out the proposal [One language everywhere](page:one-language). It changes names in the whole project. On the way, it simplifies signals and initiatives, and replaces migrations with a gate.

## How to execute it

1. Commit the finished work first, so that every change in this plan is easy to see.
2. Stop the controller. The built-in agents would otherwise run on the code that they change.
3. Stop the listeners of Claude Code (Sonnet), Claude Code (Haiku), and Codex (Astra). Only one listener then runs while data is converted, as the plan expects.
4. Choose Claude Code (Opus) under **All steps**, and Codex (Astra) for the two reviews. Opus does the twelve work steps. The reviews come from a different model than the work.
5. Execute the plan. Connect Codex again when the first review is next. Until then, that step waits. You can also send only some steps, and every step leaves Atelier in a working state.

Six steps change stored data: the gate, the model, the initiative, the signals, the extension interface, and the browser. The web app is not available while the agent works on one of them. Everything that you wrote before stays.

Executing the plan also allows one commit for each step. Nothing is pushed or published.

## How upgrades work

When Atelier starts, it compares the versions of Core and of the Playbooks with those in the workspace. If they do not match, it stops and shows a prompt like this one:

```text
This workspace needs an upgrade before Atelier can open it.

  Core: version 1, needs 2
  My project (Hyperagentic Software): version 2, needs 3

Run this prompt in your coding agent:

--------------------------------------------------
Upgrade the Atelier workspace in /home/me/my-project/.atelier.

1. Stop the web app, controllers, and listeners of this workspace.
2. Commit it, or make a copy, and count its pages, records, and comments.
3. Core, from version 1 to 2:
   - Rename workspace.json in each initiative to initiative.json.
   - ...
4. Hyperagentic Software, from version 2 to 3:
   - ...
5. Set the new versions, run atelier validate, and compare the numbers.
--------------------------------------------------
```

The prompt has the complete instructions of Core and of each Playbook, in the right order. Atelier writes no file for it.

| Situation | What happens |
| --- | --- |
| The versions match | Atelier starts |
| Core or a Playbook is newer than the workspace | Atelier stops and shows the prompt |
| Only the data on this machine is older, for example after you upgraded on another one | Atelier stops and shows a short prompt for this data |
| The workspace is newer than Atelier | Atelier stops and says that you have to update it |

Files on your machine that belong to one initiative have its id and the time when it was created in their name, such as `api-20261219T185606388Z`. **Example:** Two branches each have an initiative called `api`. Each one keeps its own costs and open tasks when you switch.

A version only changes when existing data has to change, so most releases need no upgrade. Authors of Playbooks write instructions instead of migration code, and the `migrate` command disappears.

This workspace changes together with each step. The last step tries the whole upgrade once more on a copy from before the plan.

## Commands

| Today | Then |
| --- | --- |
| `list-pages`, `get-page`, `upsert-page`, `patch-page`, `delete-page` | `page list`, `page get`, `page upsert`, `page patch`, `page delete` |
| `scaffold-docs` | `page scaffold` |
| `context --for <id>` | `artifact get <id>` |
| `list-initiatives`, `new-initiative`, `use-initiative` | `initiative list`, `initiative create`, `initiative open` |
| `update-config` | `initiative update` |
| `snapshot` | `initiative get` |
| `list-iterations` and `archive list`, `archive close` | `iteration list`, `iteration close` |
| `list-playbooks` | `playbook list` |
| `list-templates` | `hyperagentic template list` |
| Only in `outline` | `hyperagentic phase list` |
| `record list`, `record get`, `record upsert`, `record delete`, each with `--collection <name>` | `hyperagentic record list <name>`, and the same for the others |
| `operation run incorporate-decision` | `hyperagentic incorporate-decision` |
| `operation describe incorporate-decision` | `hyperagentic incorporate-decision --help` |
| `agents list` | `role list` for the roles, and `agent list` for your own agents |
| `agents tools`, `agents set-tools` | `role tools`, `role set-tools` |
| `renew`, `release` | `signal renew`, `signal release` |
| `ack` | `signal finish` |
| `impact-report`, `save-impact-report` | `impact get`, `impact save` |
| `overview`, `result` | `result list`, `result get` |
| `export-static` | `export` |
| `--lease <minutes>` | `--claim-for <minutes>` |
| `--type <docType>` | `--type <page type>` |

These stay: `serve`, `init`, `listen`, `finish`, `controller`, `outline`, `search`, `validate`, `drift`, `reconcile`, and `operation` for the operations of Core. The listener keeps its options `--agent`, `--initiative`, `--name`, `--role`, and `--target`.

## Actions of signals

| Today | Then |
| --- | --- |
| `batch-comments` | `comment`. A signal with several comments has one task for each |
| `update-downstream`, to reconcile a page or record | `reconcile` |
| `update-downstream`, from the button of a page template | `update-page` |
| `update-downstream`, to check the measures of Atelier Impact | `check-measures` |
| `migrate` | Removed |

These stay: `comment`, `message`, `self-dev-edit`, and those of the Playbook, such as `answer-question`, `record-choice`, `apply-decision`, `fetch-source`, `grill`, `execute-plan`, and `report-plan`.

## HTTP routes

Every route for the content of an initiative starts with `/api/initiatives/:id`, for example `/api/initiatives/:id/pages`, `/comments`, `/signals`, and `/agents`. The header that chooses the initiative today disappears.

| Today | Then |
| --- | --- |
| `/api/snapshot` | `/api/initiatives/:id` |
| `/api/config` | `/api/initiatives/:id` |
| `/api/initiatives/:id/activate` | `/api/initiatives/:id/open` |
| `/api/comments/flush` | `/api/initiatives/:id/comments/send` |
| `/api/role-settings/:role` | `/api/initiatives/:id/roles/:role/settings` |
| `/api/records/decisions` | `/api/initiatives/:id/playbooks/hyperagentic/records/decisions` |
| `/api/ext/hyperagentic-software/…` | `/api/initiatives/:id/playbooks/hyperagentic/…` |
| `/api/migrate` | Removed |
| `/api/agents/state?initiative=<id>`, `/console`, `/record/<id>` | `/api/initiatives/:id/agents/state`, `/console`, `/record/<id>` |
| `/api/agents/controller?initiative=<id>` | `/api/initiatives/:id/controller` |
| `/api/ext/<extension>/…`, for an extension without a Playbook | `/api/initiatives/:id/extensions/<extension>/…` |
| `/api/inbox` | `/api/initiatives/:id/inbox` |
| `/api/external-agents/:agent` | `/api/initiatives/:id/external-agents/:agent` |
| `/api/initiatives`, `/api/docs`, `/api/events` | Stay |

## Glossary and decisions

The names are only one part. After the code has its new names, two steps compare it with what you decided:

- **Glossary:** Each term is compared with the code. The code has to use the word, do what the definition says, and keep what is always true.
- **Decisions:** Each accepted decision is compared with the code. Small differences are fixed. If it is not clear which side is right, you get a question. The texts then get the new commands, addresses, and file names. If the main sentence of a decision has to change, you get one question with all old and new texts first.

Three differences are known already and are on the page [What is left](page:open-problems).

## Documentation affected

The README, all pages in `docs`, `SKILL.md`, the references, `SECURITY.md`, and `AGENTS.md`. Two pages are new: a glossary, and how upgrades work.

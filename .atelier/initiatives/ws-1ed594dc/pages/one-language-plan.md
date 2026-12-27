---
slug: one-language-plan
type: executable-plan
phase: plan
order: 10
dependsOn:
  - one-language
  - dec-names-address
  - dec-names-gate
  - dec-names-migrate
  - dec-names-old
  - dec-names-terms
  - dec-names-page
  - dec-names-reconcile
  - dec-names-cli
title: "One language everywhere: plan"
summary: Thirteen steps that bring the code, all interfaces, and the
  documentation in line with the glossary.
updatedAt: 2026-12-27T17:36:32.940Z
---

This plan carries out the proposal [One language everywhere](page:one-language). It changes names in the whole project. On the way, it simplifies signals and initiatives, and replaces migrations with a gate.

## How to execute it

1. Commit the finished work first, so that every change in this plan is easy to see.
2. Stop the controller. The built-in agents would otherwise run on the code that they change. All steps then go to your external agent.
3. Execute the plan. You can also send only some steps, and every step leaves Atelier in a working state.

Executing the plan also allows one commit for each step. Nothing is pushed or published.

## How upgrades work

When Atelier starts, it compares the versions of Core and of the Playbooks with those in the workspace. If they do not match, it stops and shows a prompt like this one:

```text
This workspace needs an upgrade before Atelier can open it.

  Core: version 1, needs 2
  My project (Hyperagentic Software): version 2, needs 3

Run this prompt in your coding agent:

  Read .atelier/.local/upgrade.md and upgrade this Atelier workspace as it says.
```

The file has the instructions of Core and of each Playbook, in the right order. It tells the agent to keep a copy, what to change, how to compare the result, and which versions to set at the end.

| Situation | What happens |
| --- | --- |
| The versions match | Atelier starts |
| Core or a Playbook is newer than the workspace | Atelier stops and shows the prompt |
| The workspace is newer than Atelier | Atelier stops and says that you have to update it |

A version only changes when existing data has to change, so most releases need no upgrade. Authors of Playbooks write instructions instead of migration code, and the `migrate` command disappears.

This workspace changes together with each step. Your other project is upgraded at the end, through the gate. For that step, the agent asks you where the project is.

## Commands

| Today | Then |
| --- | --- |
| `list-pages`, `get-page`, `upsert-page`, `patch-page`, `delete-page` | `page list`, `page get`, `page upsert`, `page patch`, `page delete` |
| `scaffold-docs` | `page scaffold` |
| `context --for <id>` | `artifact get <id>` |
| `list-initiatives`, `new-initiative`, `use-initiative` | `initiative list`, `initiative create`, `initiative open` |
| `update-config` | `initiative update` |
| `snapshot` | `initiative get` |
| `list-iterations`, `archive close` | `iteration list`, `iteration close` |
| `list-playbooks`, `list-templates` | `playbook list`, `template list` |
| `agents list`, `agents tools`, `agents set-tools` | `agent list`, `agent tools`, `agent set-tools` |
| `renew`, `release` | `signal renew`, `signal release` |
| `ack` | `signal finish` |
| `impact-report`, `save-impact-report` | `impact get`, `impact save` |
| `overview`, `result` | `result list`, `result get` |
| `export-static` | `export` |
| `--lease <minutes>` | `--claim-for <minutes>` |
| `--type <docType>` | `--type <page type>` |

These stay: `serve`, `init`, `listen`, `finish`, `controller`, `outline`, `search`, `validate`, `drift`, `reconcile`, `record`, and `operation`.

## HTTP routes

Every route for the content of an initiative starts with `/api/initiatives/:id`, for example `/api/initiatives/:id/pages`, `/records`, `/comments`, `/signals`, and `/agents`. The header that chooses the initiative today disappears.

| Today | Then |
| --- | --- |
| `/api/snapshot` | `/api/initiatives/:id` |
| `/api/config` | `/api/initiatives/:id` |
| `/api/initiatives/:id/activate` | `/api/initiatives/:id/open` |
| `/api/comments/flush` | `/api/initiatives/:id/comments/send` |
| `/api/agent-settings/:agent` | `/api/initiatives/:id/agents/:agent/settings` |
| `/api/ext/<owner>/…` | `/api/initiatives/:id/ext/<owner>/…` |
| `/api/migrate` | Removed |
| `/api/initiatives`, `/api/docs`, `/api/events` | Stay |

## Documentation affected

The README, all pages in `docs`, `SKILL.md`, the references, `SECURITY.md`, and `AGENTS.md`. Two pages are new: a glossary, and how upgrades work.

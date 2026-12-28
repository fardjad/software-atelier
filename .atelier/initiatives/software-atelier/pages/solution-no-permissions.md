---
slug: solution-no-permissions
type: note
phase: discuss
order: 14
parentSlug: discussions
dependsOn:
  - problem-no-permissions
  - instructions-set-the-scope-of-an-agent
  - agents-have-shell-access-by-default
  - a-limited-agent-reports-what-it-may-not-do
  - accepted-decisions-link-to-your-approval
title: Limit what an agent can change
summary: Whether Atelier enforces the scope of a role.
updatedAt: 2026-12-28T06:03:00.357Z
---

Solves [Every agent can do everything](page:problem-no-permissions).

[[hyperagentic:question:q-no-permissions]]

## Decision

Nothing changes for now: [instructions set the scope of an agent](/initiatives/software-atelier/views/decisions#record-instructions-set-the-scope-of-an-agent). You confirmed this on 2026-12-28. The options below stay here for later.

## What is already decided

- [Instructions set the scope of an agent](/initiatives/software-atelier/views/decisions#record-instructions-set-the-scope-of-an-agent)
- [Agents have shell access by default](/initiatives/software-atelier/views/decisions#record-agents-have-shell-access-by-default)
- [A limited agent reports what it may not do](/initiatives/software-atelier/views/decisions#record-a-limited-agent-reports-what-it-may-not-do)
- [Accepted decisions link to your approval](/initiatives/software-atelier/views/decisions#record-accepted-decisions-link-to-your-approval)

## Options

You said that better security comes later. These are the ways to do it then:

| Option | What it limits | What it does not limit |
| --- | --- | --- |
| Only the tools of the role | A built-in agent gets only the tools of Atelier that its role needs, and roles such as the editor run without a shell | Your own agents, such as Claude Code, because they use the CLI |
| Check each change by its claim | Each command that changes something names the claim of its task, and Atelier compares it with the role | An agent with a shell, which can edit the files directly |
| Instructions only | Nothing | Everything, as today |

## Recommendation

Only the tools of the role, when you want to start with this. It is a real limit, because these agents have no other way in. Checking claims alone looks safe but is not.

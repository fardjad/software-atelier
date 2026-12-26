---
slug: solution-capabilities
type: note
phase: discuss
order: 24
parentSlug: agentic-solutions
dependsOn:
  - dec-agentic-approval-source
  - dec-agentic-capabilities
  - dec-agentic-core-boundary
  - dec-agentic-shell-access
  - problem-no-permissions
  - solution-operations
  - dec-plan-approval-check
title: Capabilities and permissions
summary: Name the kinds of work an agent may do, and check them when an operation runs.
updatedAt: 2026-12-26T18:45:31.286Z
---

Addresses [Every agent can do everything](page:problem-no-permissions).

## Proposal

A capability names a kind of work, such as `reason`, `author`, `research`, `review`, `implement`, or `verify`. Core owns the contract and the checks. Playbooks can add their own capabilities, such as `hyperagentic.grill`, and define the agent types that use them. An agent is given one or more capabilities.

Each operation states who may request it and who may carry it out. These are separate. An agent that reasons about design can request an edit without being able to write pages. An agent that writes pages cannot approve a decision.

`atelier --skill --capability author` would print only the instructions for that work. This makes the instructions shorter. It does not grant or restrict anything.

## The limit of enforcement

An agent with shell access can run any command or edit the files directly. Atelier can enforce permissions only for agents it runs itself, and only if their shell access is turned off. Built-in agents have shell access by default, as decided. For them and for external agents, capabilities are guidance. The interface and documentation should say so.

## Tradeoffs

Capabilities have no ranking. A reviewer is not a stronger author. If a task needs something no agent has, Atelier should report the gap and leave the agent's permissions unchanged.

One part is already decided, whatever happens to the rest: an agent can accept a decision only if the decision links to your approval. Atelier has no field or check for this yet, so for now the link goes in the rationale. The [first plan](page:agentic-plan) adds both.

## How we would know it works

An agent started by Atelier with only `author` and no shell access tries to accept a decision. The attempt is rejected before anything changes, even if it calls the operation by name.

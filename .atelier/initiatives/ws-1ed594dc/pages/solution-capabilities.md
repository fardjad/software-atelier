---
slug: solution-capabilities
type: note
phase: discuss
order: 24
parentSlug: agentic-solutions
dependsOn:
  - problem-no-permissions
  - solution-operations
title: Capabilities and permissions
summary: Name the kinds of work an agent may do, and check them when an operation runs.
updatedAt: 2026-12-26T17:10:01.006Z
---

Addresses [Every agent can do everything](page:problem-no-permissions).

## Proposal

A capability names a kind of work, such as `reason`, `author`, `research`, `review`, `implement`, or `verify`. Playbooks can add their own, such as `hyperagentic.grill`. An agent is given one or more capabilities.

Each operation states who may request it and who may carry it out. These are separate. An agent that reasons about design can request an edit without being able to write pages. An agent that writes pages cannot approve a decision.

`atelier --skill --capability author` would print only the instructions for that work. This makes the instructions shorter. It does not grant or restrict anything.

## The limit of enforcement

An agent with shell access can run any command or edit the files directly. Atelier can enforce permissions only for agents it runs itself, with a restricted set of tools. For external agents, capabilities are guidance. The interface and documentation should say so.

## Tradeoffs

Capabilities have no ranking. A reviewer is not a stronger author. If a task needs something no agent has, Atelier should report the gap and leave the agent's permissions unchanged.

Recording who approved a decision is useful even without the rest of this proposal.

## How we would know it works

An agent started by Atelier with only `author` tries to accept a decision. The attempt is rejected before anything changes, even if it calls the operation by name.

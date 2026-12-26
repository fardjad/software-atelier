---
slug: problem-plan-handoff
type: note
phase: discover
order: 16
parentSlug: agentic-problems
title: Plans cannot be handed out
summary: Plan steps do not say what they depend on, what kind of work they are,
  or how to accept them.
updatedAt: 2026-12-26T17:10:00.495Z
---

## The problem

A finished plan is a list for one agent to read from top to bottom. To give steps to several agents, someone has to work out the order, decide who can do each step, and track the results outside Atelier.

## What happens today

- A plan step has an ID, title, description, status, completion time, and note (`src/playbooks/hyperagentic/schemas.ts:230`). It has no dependencies and no kind of work.
- Checks belong to the whole plan and are not linked to a step (`src/playbooks/hyperagentic/schemas.ts:239`).
- Changing a step's status does not start any work. Signals and plan steps are separate, with no shared record of who is doing what.

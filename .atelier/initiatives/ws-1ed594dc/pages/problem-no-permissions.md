---
slug: problem-no-permissions
type: note
phase: discover
order: 15
parentSlug: agentic-problems
title: Every agent can do everything
summary: Atelier does not know which agent is calling, so it cannot limit what
  that agent changes.
updatedAt: 2026-12-26T17:10:00.377Z
---

## The problem

Any agent that can run the CLI can use every command. An agent asked to fix wording can also accept a decision, delete a page, or close an iteration. Instructions are the only thing that stops it.

This matters more when a smaller model does routine work, because it is more likely to misread a request.

## What happens today

- CLI commands do not identify the caller.
- A decision record is saved as accepted unless the caller says otherwise (`src/playbooks/hyperagentic/schemas.ts:26`). It does not record who accepted it.
- Agents usually have shell access. They can edit `.atelier/` files directly, although the instructions tell them not to. Checks inside the CLI cannot prevent that.
